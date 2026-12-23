import type { OSCMetaArgument } from '@companion-module/base'
import { fadeFpsDefault } from './config.js'
import { Easing } from './easings.js'
import { dbToFloat, InstanceBaseExt } from './util.js'

export interface TransitionInfo {
	steps: number[]
}

export type FadeProps = {
	fadeDuration: number
	fadeAlgorithm: Easing.algorithm
	fadeType: Easing.curve
}

export class X32Transitions {
	private readonly transitions: Map<string, TransitionInfo>
	private readonly instance: InstanceBaseExt
	private readonly fps: number

	private tickInterval: NodeJS.Timeout | undefined

	constructor(instance: InstanceBaseExt) {
		this.transitions = new Map()
		this.instance = instance
		this.fps = instance.config.fadeFps ?? fadeFpsDefault
	}

	private sendOsc(cmd: string, arg: OSCMetaArgument): void {
		// HACK: We send commands on a different port than we run /xremote on, so that we get change events for what we send.
		// Otherwise we can have no confirmation that a command was accepted
		if (this.instance.config.host) {
			this.instance.oscSend(this.instance.config.host, 10023, cmd, [arg])
		}
	}

	public stopAll(): void {
		this.transitions.clear()

		if (this.tickInterval) {
			clearInterval(this.tickInterval)
			delete this.tickInterval
		}
	}

	private runTick(): void {
		const completedPaths: string[] = []
		for (const [path, info] of this.transitions.entries()) {
			const newValue = info.steps.shift()
			if (newValue !== undefined) {
				this.sendOsc(path, {
					type: 'f',
					value: newValue,
				})
			}
			if (info.steps.length === 0) {
				completedPaths.push(path)
			}
		}

		// Remove any completed transitions
		for (const path of completedPaths) {
			this.transitions.delete(path)
		}

		// If nothing is left, stop the timer
		if (this.transitions.size === 0) {
			this.stopAll()
		}
	}

	public runForDb(path: string, from: number | undefined, to: number, fadeProps: FadeProps | null): void {
		const floatTo = dbToFloat(to)
		const floatFrom = from !== undefined ? dbToFloat(from) : undefined
		this.run(path, floatFrom, floatTo, fadeProps)
	}

	public run(path: string, from: number | undefined, to: number, fadeProps: FadeProps | null): void {
		const interval = 1000 / this.fps
		const stepCount = Math.ceil((fadeProps?.fadeDuration ?? 0) / interval)

		if (stepCount <= 1 || typeof from !== 'number') {
			this.transitions.delete(path)
			this.sendOsc(path, { type: 'f', value: to })
		} else {
			const diff = to - from
			const steps: number[] = []

			const easing = Easing.getEasing(fadeProps?.fadeAlgorithm, fadeProps?.fadeType)
			for (let i = 1; i <= stepCount; i++) {
				const fraction = easing(i / stepCount)
				steps.push(from + diff * fraction)
			}

			this.transitions.set(path, { steps })

			if (!this.tickInterval) {
				// Start the tick if not already running
				this.tickInterval = setInterval(() => this.runTick(), 1000 / this.fps)
			}
		}
	}
}
