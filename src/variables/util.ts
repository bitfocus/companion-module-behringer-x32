import type { OscMetaArgument } from '@companion-app/osc'

export function getStringArg(args: OscMetaArgument[] | undefined, index: number): string {
	const raw = args?.[index]
	if (raw && raw.type === 's') {
		return raw.value
	} else {
		return ''
	}
}
