import { X32State } from './state.js'
import { CompanionPresetDefinitions, CompanionPresetSection } from '@companion-module/base'
import { InstanceBaseExt, X32Types } from './util.js'
import { GetLevelsChoiceConfigs, MUTE_TOGGLE } from './choices.js'

function localVariableRef(name: string): { isExpression: true; value: string } {
	return { isExpression: true, value: `$(local:${name})` }
}

export function GetPresetsList(
	_instance: InstanceBaseExt,
	state: X32State,
): [CompanionPresetSection<X32Types>[], CompanionPresetDefinitions<X32Types>] {
	const presets: CompanionPresetDefinitions<X32Types> = {}

	const levelsChoices = GetLevelsChoiceConfigs(state)

	const sampleChannel = levelsChoices.channels[0]
	const sampleInput = levelsChoices.allSources[0]
	const sampleChannelSendTarget = levelsChoices.channelSendTargets[0]
	const sampleBusSendSource = levelsChoices.busSendSources[0]
	const sampleBusSendTarget = levelsChoices.busSendTargets[0]

	presets['xlive-record'] = {
		name: 'X-Live Record',
		type: 'simple',
		style: {
			text: 'X-Live\\nRecord',
			size: 'auto',
			color: 0xffffff,
			bgcolor: 0x000000,
		},
		options: {
			stepAutoProgress: true,
		},
		steps: [
			{
				down: [
					{
						actionId: 'record',
						options: {
							state: 3,
						},
					},
				],
				up: [],
			},
			{
				down: [
					{
						actionId: 'record',
						options: {
							state: 0,
						},
					},
				],
				up: [],
			},
		],
		feedbacks: [
			{
				feedbackId: 'record',
				options: {
					state: 3,
				},
				style: {
					color: 0xffffff,
					bgcolor: 0xff0000,
				},
			},
		],
	}
	presets['xlive-add-marker'] = {
		name: 'Add marker',
		type: 'simple',
		style: {
			text: 'Add marker',
			size: 'auto',
			color: 0xffffff,
			bgcolor: 0x000000,
		},
		steps: [
			{
				down: [
					{
						actionId: 'add_marker',
						options: {},
					},
				],
				up: [],
			},
		],
		feedbacks: [],
	}

	presets['talkback-push-a'] = {
		name: 'Push to talk A',
		type: 'simple',
		style: {
			text: 'TALK A',
			size: 'auto',
			color: 0xffffff,
			bgcolor: 0x000000,
		},
		steps: [
			{
				down: [
					{
						actionId: 'talkback_talk',
						options: {
							channel: 'A',
							on: 1,
						},
					},
				],
				up: [
					{
						actionId: 'talkback_talk',
						options: {
							channel: 'A',
							on: 0,
						},
					},
				],
			},
		],
		feedbacks: [
			{
				feedbackId: 'talkback_talk',
				options: {
					channel: 'A',
				},
				style: {
					bgcolor: 0xff7f00,
					color: 0x000000,
				},
			},
		],
	}

	presets['talkback-latch-a'] = {
		name: 'Latch talk A',
		type: 'simple',
		style: {
			text: 'TALK A',
			size: 'auto',
			color: 0xffffff,
			bgcolor: 0x000000,
		},
		steps: [
			{
				down: [
					{
						actionId: 'talkback_talk',
						options: {
							channel: 'A',
							on: MUTE_TOGGLE,
						},
					},
				],
				up: [],
			},
		],
		feedbacks: [
			{
				feedbackId: 'talkback_talk',
				options: {
					channel: 'A',
				},
				style: {
					bgcolor: 0xff7f00,
					color: 0x000000,
				},
			},
		],
	}

	presets['talkback-push-b'] = {
		name: 'Push to talk B',
		type: 'simple',
		style: {
			text: 'TALK B',
			size: 'auto',
			color: 0xffffff,
			bgcolor: 0x000000,
		},
		steps: [
			{
				down: [
					{
						actionId: 'talkback_talk',
						options: {
							channel: 'B',
							on: 1,
						},
					},
				],
				up: [
					{
						actionId: 'talkback_talk',
						options: {
							channel: 'B',
							on: 0,
						},
					},
				],
			},
		],
		feedbacks: [
			{
				feedbackId: 'talkback_talk',
				options: {
					channel: 'B',
				},
				style: {
					bgcolor: 0xff7f00,
					color: 0x000000,
				},
			},
		],
	}

	presets['talkback-latch-b'] = {
		name: 'Latch talk B',
		type: 'simple',
		style: {
			text: 'TALK B',
			size: 'auto',
			color: 0xffffff,
			bgcolor: 0x000000,
		},
		steps: [
			{
				down: [
					{
						actionId: 'talkback_talk',
						options: {
							channel: 'B',
							on: MUTE_TOGGLE,
						},
					},
				],
				up: [],
			},
		],
		feedbacks: [
			{
				feedbackId: 'talkback_talk',
				options: {
					channel: 'B',
				},
				style: {
					bgcolor: 0xff7f00,
					color: 0x000000,
				},
			},
		],
	}

	if (sampleChannel) {
		presets['dip-fader-level'] = {
			name: 'Dip fader level',
			type: 'simple',
			style: {
				text: 'Dip fader',
				size: 'auto',
				color: 0xffffff,
				bgcolor: 0x000000,
			},
			localVariables: [
				{
					variableName: 'target',
					variableType: 'simple',
					headline: 'Fader to dip',
					startupValue: sampleChannel.id,
				},
			],
			steps: [
				{
					down: [
						{
							actionId: 'fader_store',
							options: {
								target: localVariableRef('target'),
							},
						},
						{
							actionId: 'fader_delta',
							options: {
								target: localVariableRef('target'),
								delta: -10,
								fadeDuration: 0,
								fadeAlgorithm: 'linear',
								fadeType: 'ease-in',
							},
						},
					],
					up: [
						{
							actionId: 'fader_restore',
							options: {
								target: localVariableRef('target'),
								fadeDuration: 0,
								fadeAlgorithm: 'linear',
								fadeType: 'ease-in',
							},
						},
					],
				},
			],
			feedbacks: [],
		}
	}

	if (sampleInput && sampleChannelSendTarget) {
		presets['dip-channel-to-bus-send'] = {
			name: 'Dip channel to bus send',
			type: 'simple',
			style: {
				text: 'Dip channel send',
				size: 'auto',
				color: 0xffffff,
				bgcolor: 0x000000,
			},
			localVariables: [
				{
					variableName: 'source',
					variableType: 'simple',
					headline: 'Channel to dip',
					startupValue: sampleInput.id,
				},
				{
					variableName: 'target',
					variableType: 'simple',
					headline: 'Bus to dip the send to',
					startupValue: sampleChannelSendTarget.id,
				},
			],
			steps: [
				{
					down: [
						{
							actionId: 'level_channel_store',
							options: {
								source: localVariableRef('source'),
								target: localVariableRef('target'),
							},
						},
						{
							actionId: 'level_channel_send_delta',
							options: {
								source: localVariableRef('source'),
								target: localVariableRef('target'),
								delta: -10,
								fadeDuration: 0,
								fadeAlgorithm: 'linear',
								fadeType: 'ease-in',
							},
						},
					],
					up: [
						{
							actionId: 'level_channel_restore',
							options: {
								source: localVariableRef('source'),
								target: localVariableRef('target'),
								fadeDuration: 0,
								fadeAlgorithm: 'linear',
								fadeType: 'ease-in',
							},
						},
					],
				},
			],
			feedbacks: [],
		}
	}

	if (sampleBusSendSource && sampleBusSendTarget) {
		presets['dip-bus-to-matrix-send'] = {
			name: 'Dip bus to matrix send',
			type: 'simple',
			style: {
				text: 'Dip bus send',
				size: 'auto',
				color: 0xffffff,
				bgcolor: 0x000000,
			},
			localVariables: [
				{
					variableName: 'source',
					variableType: 'simple',
					headline: 'Bus to dip',
					startupValue: sampleBusSendSource.id,
				},
				{
					variableName: 'target',
					variableType: 'simple',
					headline: 'Matrix to dip the send to',
					startupValue: sampleBusSendTarget.id,
				},
			],
			steps: [
				{
					down: [
						{
							actionId: 'level_bus_store',
							options: {
								source: localVariableRef('source'),
								target: localVariableRef('target'),
							},
						},
						{
							actionId: 'level_bus_send_delta',
							options: {
								source: localVariableRef('source'),
								target: localVariableRef('target'),
								delta: -10,
								fadeDuration: 0,
								fadeAlgorithm: 'linear',
								fadeType: 'ease-in',
							},
						},
					],
					up: [
						{
							actionId: 'level_bus_restore',
							options: {
								source: localVariableRef('source'),
								target: localVariableRef('target'),
								fadeDuration: 0,
								fadeAlgorithm: 'linear',
								fadeType: 'ease-in',
							},
						},
					],
				},
			],
			feedbacks: [],
		}
	}

	const structure: CompanionPresetSection<X32Types>[] = [
		{
			id: 'xlive',
			name: 'X-Live',
			definitions: ['xlive-record', 'xlive-add-marker'],
		},
		{
			id: 'talkback',
			name: 'Talkback',
			definitions: [
				{
					id: 'talkback-latching',
					type: 'simple',
					name: 'Latching',
					presets: ['talkback-latch-a', 'talkback-latch-b'],
				},
				{
					id: 'talkback-non-latching',
					type: 'simple',
					name: 'Non-latching',
					presets: ['talkback-push-a', 'talkback-push-b'],
				},
			],
		},
		{
			id: 'dip_level',
			name: 'Dip level',
			definitions: [
				{
					id: 'dip_fader_level',
					type: 'simple',
					name: 'Dip fader level',
					presets: ['dip-fader-level'],
				},
				{
					id: 'dip_channel_send',
					type: 'simple',
					name: 'Dip channel to bus send',
					presets: ['dip-channel-to-bus-send'],
				},
				{
					id: 'dip_bus_send',
					type: 'simple',
					name: 'Dip bus to matrix send',
					presets: ['dip-bus-to-matrix-send'],
				},
			],
		},
	]

	return [structure, presets]
}
