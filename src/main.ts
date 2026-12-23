import { GetActionsList } from './actions/main.js'
import { X32Config, GetConfigFields } from './config.js'
import { FeedbackId, GetFeedbacksList } from './feedback.js'
import { GetPresetsList } from './presets.js'
import { IStoredChannelObserver, X32State, X32Subscriptions } from './state.js'
import { OscUdpPort, type OscMessage, type OscMetaArgument } from '@companion-app/osc'
import {
	BooleanFeedbackUpgradeMap,
	upgradeChannelOrFaderValuesFromOscPaths,
	upgradeToBuiltinFeedbackInverted,
	upgradeToBuiltinVariableParsing,
	upgradeSetFadeDurationDefaults,
} from './upgrades.js'
import debounceFn from 'debounce-fn'
import PQueue from 'p-queue'
import { X32Transitions } from './transitions.js'
import { X32DeviceDetectorInstance } from './device-detector.js'
import {
	CompanionStaticUpgradeScript,
	InstanceBase,
	SomeCompanionConfigField,
	CreateConvertToBooleanFeedbackUpgradeScript,
	EmptyUpgradeScript,
	InstanceStatus,
	OSCSomeArguments,
} from '@companion-module/base'
import type { InstanceBaseExt, X32Types } from './util.js'
import { STORED_CHANNEL_ID, VariableDefinitions } from './variables/main.js'
import { GetCompanionVariableDefinitions, GetCompanionVariableValues } from './variables/init.js'

export const UpgradeScripts: CompanionStaticUpgradeScript<X32Config>[] = [
	EmptyUpgradeScript, // Previous version had a script
	EmptyUpgradeScript, // This script was for Companion 2.x to 3.0, and was not worth the effort to fixup for the newer api
	CreateConvertToBooleanFeedbackUpgradeScript(BooleanFeedbackUpgradeMap),
	upgradeToBuiltinFeedbackInverted,
	upgradeChannelOrFaderValuesFromOscPaths, // 4.0.0
	upgradeToBuiltinVariableParsing, // 4.0.1
	upgradeChannelOrFaderValuesFromOscPaths, // 4.0.2 - run it again, as some bugs mean some stuff was missed
	upgradeSetFadeDurationDefaults, // 4.0.3
]

/**
 * Companion instance class for the Behringer X32 Mixers.
 */
export default class X32Instance extends InstanceBase<X32Types> implements InstanceBaseExt, IStoredChannelObserver {
	private osc: OscUdpPort | undefined
	private x32State: X32State
	private x32Subscriptions: X32Subscriptions
	private transitions: X32Transitions
	public config: X32Config = {}

	/** Ping the x32 at a regular interval to tell it to keep sending us info, and for us to check it is still there */
	private heartbeat: NodeJS.Timeout | undefined
	/** Delay a reconnect a few seconds after an error, or monitor the ping for lack of response */
	private reconnectTimer: NodeJS.Timeout | undefined
	/** Once we have an osc socket ready, we send /xinfo on repeat until we get a response */
	private syncInterval: NodeJS.Timeout | undefined
	/** subscribe interval, we need to resubscribe atleast every 10 seconds to keep the subscription going
	 * we are using 5 seconds to be safe */
	private subscribeInterval: NodeJS.Timeout | undefined

	private readonly debounceUpdateCompanionBits: () => void
	private readonly requestQueue: PQueue = new PQueue({
		concurrency: 20,
		timeout: 500,
	})
	private inFlightRequests: { [path: string]: () => void } = {}

	private readonly messageFeedbacks = new Set<FeedbackId>()
	private readonly debounceMessageFeedbacks: () => void

	private readonly invalidatedVariables = new Set<string>()
	private readonly debounceUpdateVariables: () => void
	private readonly variableInvalidationMap = new Map<string, string[]>()

	/**
	 * Create an instance of an X32 module.
	 */
	constructor(internal: unknown) {
		super(internal)

		this.x32State = new X32State()
		this.x32Subscriptions = new X32Subscriptions()
		this.transitions = new X32Transitions(this)
		this.x32State.attach(this)

		this.debounceUpdateCompanionBits = debounceFn(this.updateCompanionBits.bind(this), {
			wait: 100,
			maxWait: 500,
			before: false,
			after: true,
		})

		this.debounceMessageFeedbacks = debounceFn(
			() => {
				console.log('fire feedbacks')
				const feedbacks = Array.from(this.messageFeedbacks)
				this.messageFeedbacks.clear()
				if (feedbacks.length > 0) {
					this.checkFeedbacks(feedbacks[0], ...feedbacks.slice(1))
				}
			},
			{
				wait: 100,
				maxWait: 500,
				before: true,
				after: true,
			},
		)
		this.debounceUpdateVariables = debounceFn(
			() => {
				// console.log('fire variables')
				const variables = new Set(this.invalidatedVariables.values())
				this.invalidatedVariables.clear()

				this.setVariableValues(GetCompanionVariableValues(this.x32State, variables))
			},
			{
				wait: 100,
				maxWait: 500,
				before: true,
				after: true,
			},
		)

		// Build a map of osc paths to variableIds, so we can easily invalidate variables when we get an update for an osc path
		for (const [variableId, variableDef] of Object.entries(VariableDefinitions)) {
			if (variableDef.oscPath) {
				const existing = this.variableInvalidationMap.get(variableDef.oscPath) ?? []
				existing.push(variableId)
				this.variableInvalidationMap.set(variableDef.oscPath, existing)
			}
			if (variableDef.additionalPaths) {
				for (const additionalPath of variableDef.additionalPaths) {
					const existing = this.variableInvalidationMap.get(additionalPath) ?? []
					existing.push(variableId)
					this.variableInvalidationMap.set(additionalPath, existing)
				}
			}
		}
	}

	// IStoredChannelObserver
	storedChannelChanged(): void {
		this.invalidatedVariables.add(STORED_CHANNEL_ID)
		this.debounceUpdateVariables()

		this.messageFeedbacks.add('stored-channel')
		this.messageFeedbacks.add('route-user-in')
		this.messageFeedbacks.add('route-user-out')
		this.debounceMessageFeedbacks()
	}

	/**
	 * Main initialization function called once the module
	 * is OK to start doing things.
	 */
	public async init(config: X32Config): Promise<void> {
		this.config = config

		this.updateStatus(InstanceStatus.Connecting)
		this.setupOscSocket()

		X32DeviceDetectorInstance.subscribe(this.id)

		this.updateCompanionBits()
	}

	/**
	 * Process an updated configuration array.
	 */
	public async configUpdated(config: X32Config): Promise<void> {
		this.config = config
		this.x32State.detach(this)
		this.x32State = new X32State()
		this.x32State.attach(this)

		this.x32Subscriptions = new X32Subscriptions()

		this.transitions.stopAll()
		this.transitions = new X32Transitions(this)

		if (this.config.host !== undefined) {
			this.updateStatus(InstanceStatus.Connecting)
			this.setupOscSocket()
			this.updateCompanionBits()
		}
	}

	/**
	 * Creates the configuration fields for web config.
	 */
	public getConfigFields(): SomeCompanionConfigField[] {
		return GetConfigFields()
	}

	/**
	 * Clean up the instance before it is destroyed.
	 */
	public async destroy(): Promise<void> {
		if (this.reconnectTimer) {
			clearTimeout(this.reconnectTimer)
			this.reconnectTimer = undefined
		}
		if (this.syncInterval) {
			clearInterval(this.syncInterval)
			this.syncInterval = undefined
		}

		if (this.heartbeat) {
			clearInterval(this.heartbeat)
			this.heartbeat = undefined
		}

		if (this.subscribeInterval) {
			clearInterval(this.subscribeInterval)
			this.subscribeInterval = undefined
		}
		X32DeviceDetectorInstance.unsubscribe(this.id)

		this.transitions.stopAll()
		this.x32State.detach(this)

		this.closeOscSocket()

		this.log('debug', 'destroy')
	}

	private updateCompanionBits(): void {
		this.setVariableDefinitions(GetCompanionVariableDefinitions())
		this.setVariableValues(GetCompanionVariableValues(this.x32State))

		this.setFeedbackDefinitions(GetFeedbacksList(this, this.x32State, this.x32Subscriptions, this.queueEnsureLoaded))
		this.setActionDefinitions(
			GetActionsList({
				transitions: this.transitions,
				state: this.x32State,
				ensureLoaded: this.queueEnsureLoaded,
				sendOsc: (cmd: string, args: OSCSomeArguments): void => {
					// HACK: We send commands on a different port than we run /xremote on, so that we get change events for what we send.
					// Otherwise we can have no confirmation that a command was accepted
					// console.log(`osc command: ${cmd} ${JSON.stringify(args)}`)

					if (this.config.host) {
						this.oscSend(this.config.host, 10023, cmd, args)
					}
				},
			}),
		)

		this.setPresetDefinitions(...GetPresetsList(this, this.x32State))

		this.checkAllFeedbacks()

		// Ensure all feedbacks & actions have an initial value, if we are connected
		if (this.heartbeat) {
			this.subscribeActions()
		}
	}

	private pulse(): void {
		if (!this.osc) return

		this.osc.send({
			address: '/xremote',
			args: [],
		})

		if (!this.syncInterval) {
			// Once handshaked, poll something with a response
			this.osc.send({ address: '/xinfo', args: [] })
			if (!this.reconnectTimer) {
				this.reconnectTimer = setTimeout(() => {
					// Timed out
					this.reconnectTimer = undefined
					this.setupOscSocket()
				}, 5000)
			}
		}
	}

	/** Close the current socket (if any), detaching it so that its late events can't affect a replacement */
	private closeOscSocket(): void {
		if (this.heartbeat) {
			clearInterval(this.heartbeat)
			this.heartbeat = undefined
		}
		if (this.subscribeInterval) {
			clearInterval(this.subscribeInterval)
			this.subscribeInterval = undefined
		}

		const port = this.osc
		this.osc = undefined
		if (port) {
			port.removeAllListeners()
			// Swallow anything emitted while the socket is closing
			port.on('error', () => {})
			port.close()
		}
	}

	/** Schedule a reconnect, unless one is already pending */
	private scheduleReconnect(delay: number): void {
		if (this.reconnectTimer) return
		this.reconnectTimer = setTimeout(() => {
			if (this.syncInterval) {
				clearInterval(this.syncInterval)
				this.syncInterval = undefined
			}

			this.reconnectTimer = undefined
			this.setupOscSocket()
		}, delay)
	}

	private setupOscSocket(): void {
		this.updateStatus(InstanceStatus.Connecting)

		if (this.reconnectTimer) {
			clearTimeout(this.reconnectTimer)
			this.reconnectTimer = undefined
		}
		if (this.syncInterval) {
			clearInterval(this.syncInterval)
			this.syncInterval = undefined
		}

		this.closeOscSocket()

		const port = new OscUdpPort({
			localAddress: '0.0.0.0',
			localPort: 0,
			broadcast: true,
			remoteAddress: this.config.host,
			remotePort: 10023,
		})
		this.osc = port

		port.on('error', (err: NodeJS.ErrnoException): void => {
			if (!err.code) {
				// Not a socket error, but a packet that couldn't be encoded, or a throw from one of our listeners.
				// The connection is still fine
				this.log('warn', `OSC error: ${err.message}`)
				return
			}

			this.log('error', `Error: ${err.message}`)
			this.updateStatus(InstanceStatus.ConnectionFailure, err.message)
			this.requestQueue.clear()
			this.inFlightRequests = {}

			this.closeOscSocket()
			this.scheduleReconnect(2000)
		})
		port.on('decodeError', (err) => {
			this.log('debug', `Received a malformed OSC packet: ${err.message}`)
		})
		port.on('ready', () => {
			this.pulse()
			this.heartbeat = setInterval(() => {
				this.pulse()
			}, 1500)

			this.subscribeForUpdates()
			this.subscribeInterval = setInterval(() => {
				this.subscribeForUpdates()
			}, 5000)

			this.requestQueue.clear()
			this.inFlightRequests = {}

			const doSync = (): void => {
				if (this.osc) {
					this.osc.send({ address: '/xinfo', args: [] })
					this.osc.send({ address: '/-snap/name', args: [] })
					this.osc.send({ address: '/-snap/index', args: [] })
				}
			}
			if (!this.syncInterval) {
				this.syncInterval = setInterval(doSync, 2000)
			}
			doSync()

			this.updateStatus(InstanceStatus.Connecting, 'Syncing')
		})

		port.on('close', () => {
			// The socket was closed by something other than closeOscSocket(), so reconnect
			this.log('debug', 'OSC socket closed unexpectedly')
			this.updateStatus(InstanceStatus.Disconnected)
			this.requestQueue.clear()
			this.inFlightRequests = {}

			this.closeOscSocket()
			this.scheduleReconnect(2000)
		})

		port.on('message', (message): void => {
			// console.log('Message', message)
			// The X32 never sends array arguments
			const args = message.args as OscMetaArgument[]
			this.x32State.set(message.address, args)

			if (this.inFlightRequests[message.address]) {
				this.inFlightRequests[message.address]()
				delete this.inFlightRequests[message.address]
			}

			this.triggerInvalidationsFromOsc(message)

			switch (message.address) {
				case '/xinfo':
					this.updateStatus(InstanceStatus.Ok)

					if (this.reconnectTimer) {
						// Clear the timer, as it is alive
						clearTimeout(this.reconnectTimer)
						this.reconnectTimer = undefined
					}

					if (this.syncInterval) {
						// Sync success, stop the interval
						clearInterval(this.syncInterval)
						this.syncInterval = undefined

						// Load the initial data
						this.loadVariablesData()
						this.loadPresetData()
					}
					break
			}
		})

		port.open()
	}

	// called every 5 seconds while there is an osc connection to keep subscriptions open
	private subscribeForUpdates(): void {
		this.osc?.send({
			address: '/subscribe',
			args: [
				{ type: 's', value: '/-stat/tape/etime' },
				{ type: 'i', value: 20 },
			],
		})
	}

	private loadVariablesData(): void {
		for (const definition of Object.values(VariableDefinitions)) {
			if (definition.oscPath) this.queueEnsureLoaded(definition.oscPath)
			if (definition.additionalPaths) {
				definition.additionalPaths.forEach(this.queueEnsureLoaded)
			}
		}
	}

	private loadPresetData(): void {
		// TODO: Is this still needed?
		const options = [...Array(100).keys()].map((x) => `${x + 1}`.padStart(3, '0'))
		options.forEach((option) => {
			;['ch', 'fx', 'r', 'mon'].forEach((lib) => {
				this.queueEnsureLoaded(`/-libs/${lib}/${option}/hasdata`)
				this.queueEnsureLoaded(`/-libs/${lib}/${option}/name`)
			})
		})
	}

	private queueEnsureLoaded = (path: string | undefined): void => {
		if (!path) return

		this.requestQueue
			.add(async () => {
				const port = this.osc
				if (!port) return

				if (this.inFlightRequests[path]) {
					this.log('debug', `Ignoring request "${path}" as one in flight`)
					return
				}

				if (this.x32State.get(path)) {
					this.log('debug', `Ignoring request "${path}" as data is already loaded`)
					return
				}

				// console.log('starting request', path)

				const p = new Promise<void>((resolve) => {
					this.inFlightRequests[path] = resolve
				})

				port.send({
					address: path,
					args: [],
				})

				await p
			})
			.catch((e: unknown) => {
				delete this.inFlightRequests[path]
				// The queue was cleared (eg on disconnect), so this is expected
				if (e instanceof DOMException && e.name === 'AbortError') return
				this.log('error', `Request failed for "${path}": (${e})`)

				// TODO If a timeout, can/should we retry it?
			})
	}

	private triggerInvalidationsFromOsc(msg: OscMessage): void {
		// Check for any feedbacks to invalidate
		const toUpdate = this.x32Subscriptions.getFeedbacks(msg.address)
		if (toUpdate.length > 0) {
			toUpdate.forEach((f) => this.messageFeedbacks.add(f))
			this.debounceMessageFeedbacks()
		}

		// Check for any variables to invalidate
		const variableIds = this.variableInvalidationMap.get(msg.address)
		if (variableIds) {
			variableIds.forEach((id) => this.invalidatedVariables.add(id))
			this.debounceUpdateVariables()
		}

		// Name changes mean the actions&feedbacks need to be regenerated
		if (msg.address.match('/config/name$')) {
			this.debounceUpdateCompanionBits()
		}
	}
}
