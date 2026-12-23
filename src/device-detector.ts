import { createModuleLogger } from '@companion-module/base'
import { OscUdpPort } from '@companion-app/osc'

const logger = createModuleLogger('device-detector')

export interface DeviceInfo {
	deviceName: string
	address: string
	lastSeen: number
}

export interface X32DeviceDetector {
	subscribe(instanceId: string): void
	unsubscribe(instanceId: string): void
	listKnown(): DeviceInfo[]
}

class X32DeviceDetectorImpl implements X32DeviceDetector {
	private readonly subscribers = new Set<string>()
	private osc: OscUdpPort | undefined
	private knownDevices = new Map<string, DeviceInfo>()
	private queryTimer: NodeJS.Timeout | undefined
	private restartTimer: NodeJS.Timeout | undefined

	public subscribe(instanceId: string): void {
		const startListening = this.subscribers.size === 0

		this.subscribers.add(instanceId)

		if (startListening) {
			this.knownDevices.clear()
			this.startListening()
		}
	}

	public unsubscribe(instanceId: string): void {
		if (this.subscribers.delete(instanceId) && this.subscribers.size === 0) {
			this.stopListening()
		}
	}

	public listKnown(): DeviceInfo[] {
		return Array.from(this.knownDevices.values()).sort((a, b) => a.deviceName.localeCompare(b.deviceName))
	}

	private startListening(): void {
		if (this.subscribers.size === 0) {
			return
		}

		const port = new OscUdpPort({
			localAddress: '0.0.0.0',
			localPort: 0,
			broadcast: true,
			remoteAddress: '255.255.255.255', // broadcast it
			remotePort: 10023,
		})
		this.osc = port

		port.on('error', (err: Error): void => {
			if (this.osc !== port) return
			logger.debug(`osc error: ${err}`)

			this.restartListening()
		})
		port.on('decodeError', (err) => {
			logger.debug(`Received a malformed OSC packet: ${err.message}`)
		})
		port.on('ready', () => {
			if (this.osc !== port) return
			logger.debug('osc ready')

			if (!this.queryTimer) {
				this.queryTimer = setInterval(() => this.sendQuery(), 30000)
			}

			this.sendQuery()
		})

		port.on('close', () => {
			if (this.osc !== port) return
			logger.debug('osc closed')

			this.restartListening()
		})

		port.on('message', (message): void => {
			const getStringArg = (index: number): string => {
				const raw = message.args[index]
				if (raw && !Array.isArray(raw) && raw.type === 's') {
					return raw.value
				} else {
					return ''
				}
			}

			const info: DeviceInfo = {
				address: getStringArg(0),
				deviceName: getStringArg(1),
				lastSeen: Date.now(),
			}
			if (!info.address) return

			if (!this.knownDevices.has(info.address)) {
				logger.info(`Heard from ${info.address} (${info.deviceName})`)
			}
			this.knownDevices.set(info.address, info)

			// Prune out any not seen for over a minute
			for (const [id, data] of Array.from(this.knownDevices.entries())) {
				if (data.lastSeen < Date.now() - 60000) {
					this.knownDevices.delete(id)
					logger.info(`Lost ${data.address} (${data.deviceName})`)
				}
			}
		})

		port.open()
	}

	/** Restart the listener, after a short delay to avoid spinning on a persistent error */
	private restartListening(): void {
		this.closePort()
		if (!this.restartTimer) {
			this.restartTimer = setTimeout(() => {
				this.restartTimer = undefined
				this.startListening()
			}, 5000)
		}
	}

	/** Close the socket and stop querying, keeping the known devices */
	private closePort(): void {
		const port = this.osc
		this.osc = undefined
		if (port) {
			port.removeAllListeners()
			// Swallow anything emitted while the socket is closing
			port.on('error', () => {})
			port.close()
		}

		if (this.queryTimer) {
			clearInterval(this.queryTimer)
			this.queryTimer = undefined
		}
	}

	private stopListening(): void {
		this.closePort()

		if (this.restartTimer) {
			clearTimeout(this.restartTimer)
			this.restartTimer = undefined
		}

		this.knownDevices.clear()
	}

	private sendQuery(): void {
		if (this.osc) {
			this.osc.send({ address: '/xinfo', args: [] })
		}
	}
}

export const X32DeviceDetectorInstance: X32DeviceDetector = new X32DeviceDetectorImpl()
