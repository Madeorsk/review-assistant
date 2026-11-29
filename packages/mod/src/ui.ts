import type { Elements } from 'claude-code'

/** The elements every surface the mod draws on carries, as `$.ui.resolve(e)` hands them out. */
export type Ui = Pick<Elements['terminal'] | Elements['desktop'], 'Box' | 'Text' | 'Button' | 'Code' | 'Input' | 'Link'>
