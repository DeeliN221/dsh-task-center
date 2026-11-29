/**
 * The board's own vector glyphs.
 *
 * Every control glyph the board draws comes from here, so one action always
 * has one metaphor and one stroke recipe: a 16-unit viewBox, `currentColor`,
 * 1.3 stroke, round caps and joins — the same recipe the sidebar panel glyph
 * (`native-panel.tsx`) uses, which is why the board's chrome and its sidebar
 * row read as one product. Icon-only controls pass a localized `title` and an
 * accessible name at the call site; the glyph itself is always decorative.
 *
 * @module @linxin666/dsh-client-ui-task-board/client/board/icons
 */
import type { ReactNode, ReactElement } from 'react'

/** Stroke geometry shared by every board glyph. */
const GLYPH = {
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.3,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const

/** Props of one board glyph: the shared recipe plus an explicit pixel size. */
export interface BoardIconProps {
  /** Rendered square edge in CSS pixels. */
  size?: number
}

/** Render one board glyph through the shared stroke recipe. */
function Glyph({ size = 14, children }: BoardIconProps & { children: ReactNode }): ReactElement {
  return (
    <svg {...GLYPH} width={size} height={size}>
      {children}
    </svg>
  )
}

/** Leave the board: the back-to-chat chevron. */
export function IconChevronLeft(props: BoardIconProps): ReactElement {
  return <Glyph {...props}><path d="M10 3.5 5.5 8 10 12.5" /></Glyph>
}

/** Dismiss a transient surface. */
export function IconClose(props: BoardIconProps): ReactElement {
  return <Glyph {...props}><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></Glyph>
}

/** Add: create a task, a label row, or a subtask. */
export function IconPlus(props: BoardIconProps): ReactElement {
  return <Glyph {...props}><path d="M8 3.5v9M3.5 8h9" /></Glyph>
}

/** Open the execution's session transcript. */
export function IconSession(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props}>
      <rect x="2.2" y="3.2" width="11.6" height="9.6" rx="1.6" />
      <path d="M5.3 6.6l1.9 1.7-1.9 1.7M8.8 10h2.4" />
    </Glyph>
  )
}

/** Switch a column to single-line cards. */
export function IconCompactRows(props: BoardIconProps): ReactElement {
  return <Glyph {...props}><path d="M3 4.5h10M3 8h10M3 11.5h10" /></Glyph>
}

/** Switch a column back to full cards. */
export function IconExpandRows(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props}>
      <rect x="2.6" y="2.6" width="10.8" height="4.4" rx="1.2" />
      <rect x="2.6" y="9" width="10.8" height="4.4" rx="1.2" />
    </Glyph>
  )
}

/** Filter by label: the tag filter's compact (icon-only) form. */
export function IconTag(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props}>
      <path d="M8.6 2.2H3.4a1.2 1.2 0 0 0-1.2 1.2v5.2l6 6 6.4-6.4z" />
      <circle cx="5.1" cy="5.1" r="0.9" />
    </Glyph>
  )
}

/** Subtask visibility: a parent card with its children tucked underneath.
 *  Deliberately not a stack of full-width lines — that glyph is the column
 *  density switch, and two different controls must not share one metaphor. */
export function IconSubtasks(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props}>
      <path d="M2.6 3.2h10.8M2.6 3.2v9.2M5.8 7.8h7.6M5.8 12.4h7.6" />
    </Glyph>
  )
}

/** The archive view: a lidded box. */
export function IconArchive(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props}>
      <rect x="2.4" y="2.6" width="11.2" height="3" rx="0.8" />
      <path d="M3.6 5.6v6.2c0 .5.4.9.9.9h7c.5 0 .9-.4.9-.9V5.6M6.4 8.8h3.2" />
    </Glyph>
  )
}

/** A scheduled run: the recurrence mark on a card. */
export function IconClock(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props}>
      <circle cx="8" cy="8" r="5.4" />
      <path d="M8 5.2V8l2 1.4" />
    </Glyph>
  )
}
