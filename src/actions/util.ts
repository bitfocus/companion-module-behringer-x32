import type {
	CompanionOptionValues,
	CompanionActionEvent,
	OSCMetaArgument,
	CompanionActionInfo,
	CompanionActionDefinitionCallbackWithoutResult,
	CompanionActionDefinitionSubscribeHooks,
	CompanionActionDefinitionNoSubscribeHooks,
} from '@companion-module/base'
import type { OscMetaArgument } from '@companion-app/osc'
import type { ActionsProps } from './main.js'
import { MUTE_TOGGLE } from '../choices.js'

export function actionSubscriptionWrapper<TOptions extends CompanionOptionValues>(
	props: ActionsProps,
	input: {
		getPath: (options: TOptions) => string | null
		execute: (
			evt: CompanionActionEvent<TOptions>,
			cachedData: OscMetaArgument[] | undefined,
			path: string,
		) => OSCMetaArgument | OSCMetaArgument[] | undefined
		shouldSubscribe: ((options: TOptions) => boolean) | boolean
		optionsToMonitorForSubscribe: Extract<keyof TOptions, string>[]
	},
): CompanionActionDefinitionCallbackWithoutResult<TOptions> &
	(CompanionActionDefinitionSubscribeHooks<TOptions> | CompanionActionDefinitionNoSubscribeHooks) {
	const callback = (evt: CompanionActionEvent<TOptions>): void => {
		const path = input.getPath(evt.options)
		if (!path) return

		const cachedData = props.state.get(path)
		const values = input.execute(evt, cachedData, path)

		// Check if the action gave values
		if (!values) return

		props.sendOsc(path, values)
	}

	// Only define the subscribe method when it does something
	if (!input.shouldSubscribe) return { callback }

	return {
		callback,
		subscribe: (evt: CompanionActionInfo<TOptions>) => {
			const path = input.getPath(evt.options)
			if (path) props.ensureLoaded(path)
		},
		optionsToMonitorForSubscribe: input.optionsToMonitorForSubscribe,
	}
}

export function getResolveOnOffMute(
	cachedData: OscMetaArgument[] | undefined,
	cmdIsCalledOn: boolean,
	value: number,
): number {
	if (value === MUTE_TOGGLE) {
		const currentVal = cachedData && cachedData[0]?.type === 'i' && cachedData[0]?.value
		if (typeof currentVal === 'number') {
			return currentVal === 0 ? 1 : 0
		} else {
			// default to off
			return cmdIsCalledOn ? 0 : 1
		}
	} else {
		return value
	}
}
