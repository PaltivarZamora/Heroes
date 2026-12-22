import { useEffect, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import type { ArmyRowId } from '../session/accessors'
import { heroPortraitUrl } from './slotArt'
import { UnitStackFace, type UnitStackView } from './unitStack'
import { AbilityTip } from './AbilityTip'

export function PortraitFace({
  label,
  filename,
}: {
  label: string
  filename: string | null
}) {
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    setMissing(false)
  }, [filename])
  if (!filename) {
    return label
  }
  if (missing) {
    return (
      <span className="town-building-slot-filename unit-art-placeholder">
        {filename}
      </span>
    )
  }
  return (
    <img
      src={heroPortraitUrl(filename)}
      alt={label}
      onError={() => setMissing(true)}
    />
  )
}

function maybeTip(
  description: ReactNode | null | undefined,
  child: ReactNode,
  placement?: 'default' | 'beside-right' | 'beside-left',
  rich?: boolean,
) {
  if (description == null || description === '') {
    return child
  }
  const useRich = rich ?? typeof description !== 'string'
  return (
    <AbilityTip
      description={description}
      placement={placement ?? 'default'}
      rich={useRich}
    >
      {child}
    </AbilityTip>
  )
}

export type ArmySlotActions = {
  canUpgrade?: boolean
  canSplit?: boolean
  upgradeTip?: string
  splitTip?: string
  onUpgrade?: () => void
  onSplit?: () => void
}

export function ArmyRow({
  row,
  heroId,
  portraitLabel,
  portraitFilename,
  armyStacks,
  portraitTip,
  slotTip,
  slotActions,
  onSlotPointerDown,
  onEmptySlotPointerDown,
  onPortraitClick,
  portraitUpgrade,
  trailingSlot,
  orientation = 'horizontal',
  showPortrait = true,
  padSlotsTo,
  portraitOverlay,
  evenlyPickHighlight,
  catalog,
}: {
  row: ArmyRowId
  heroId?: string | null
  portraitLabel: string
  portraitFilename: string | null
  armyStacks: UnitStackView[]
  portraitTip?: ReactNode | null
  slotTip?: (slot: number, stack: UnitStackView) => ReactNode | null
  slotActions?: (slot: number, stack: UnitStackView) => ArmySlotActions
  onSlotPointerDown?: (slot: number, event: ReactPointerEvent) => void
  onEmptySlotPointerDown?: (slot: number, event: ReactPointerEvent) => void
  onPortraitClick?: () => void
  portraitUpgrade?: { show: boolean; tip?: string; onClick: () => void }
  trailingSlot?: ReactNode
  orientation?: 'horizontal' | 'vertical'
  showPortrait?: boolean
  padSlotsTo?: number
  portraitOverlay?: ReactNode
  evenlyPickHighlight?: boolean
  catalog?: import('./catalog').ReferenceCatalog | null
}) {
  const portrait = <PortraitFace label={portraitLabel} filename={portraitFilename} />
  const portraitInner = (
    <>
      {portrait}
      {portraitOverlay ? (
        <span className="game-hero-steps-overlay">{portraitOverlay}</span>
      ) : null}
      {portraitUpgrade?.show ? (
        <button
          type="button"
          className="army-slot-btn army-slot-btn-upgrade army-portrait-upgrade"
          aria-label="Upgrade all"
          title={portraitUpgrade.tip ?? 'Upgrade all'}
          onClick={(event) => {
            event.stopPropagation()
            portraitUpgrade.onClick()
          }}
        >
          ↑
        </button>
      ) : null}
    </>
  )
  const portraitBox = onPortraitClick ? (
    <button
      type="button"
      className="town-army-box town-army-portrait"
      data-portrait={row}
      data-hero-id={heroId ?? undefined}
      aria-label={portraitLabel}
      onClick={onPortraitClick}
    >
      {portraitInner}
    </button>
  ) : (
    <div
      className="town-army-box town-army-portrait"
      data-portrait={row}
      data-hero-id={heroId ?? undefined}
      aria-label={portraitLabel}
    >
      {portraitInner}
    </div>
  )
  const padCount =
    padSlotsTo != null
      ? Math.max(
          0,
          padSlotsTo -
            armyStacks.length -
            (showPortrait ? 1 : 0) -
            (trailingSlot ? 1 : 0),
        )
      : 0

  return (
    <div
      className={
        orientation === 'vertical'
          ? 'town-army-row town-army-row-vertical'
          : 'town-army-row'
      }
    >
      {showPortrait ? maybeTip(portraitTip, portraitBox) : null}
      {armyStacks.map((stack, index) => {
        const slot = index + 1
        const tip = slotTip?.(slot, stack) ?? null
        const actions = slotActions?.(slot, stack)
        const face = <UnitStackFace {...stack} catalog={catalog} />
        const box = (
          <div
            role="button"
            tabIndex={stack.empty ? -1 : 0}
            className={`town-army-box town-army-slot${evenlyPickHighlight && stack.empty ? ' army-evenly-pick' : ''}`}
            data-row={row}
            data-slot={slot}
            data-hero-id={heroId ?? undefined}
            onPointerDown={(event) => {
              if (stack.empty) {
                onEmptySlotPointerDown?.(slot, event)
                return
              }
              onSlotPointerDown?.(slot, event)
            }}
            onKeyDown={(event) => {
              if (stack.empty) {
                return
              }
              if (event.key !== 'Enter' && event.key !== ' ') {
                return
              }
              event.preventDefault()
              onSlotPointerDown?.(
                slot,
                event as unknown as ReactPointerEvent,
              )
            }}
            onContextMenu={(event) => event.preventDefault()}
          >
            {face}
            {!stack.empty && actions?.canUpgrade ? (
              <button
                type="button"
                className="army-slot-btn army-slot-btn-upgrade"
                aria-label="Upgrade stack"
                title={actions.upgradeTip ?? 'Upgrade'}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation()
                  actions.onUpgrade?.()
                }}
              >
                ↑
              </button>
            ) : null}
            {!stack.empty && actions?.canSplit ? (
              <button
                type="button"
                className="army-slot-btn army-slot-btn-split"
                aria-label="Split stack"
                title={actions.splitTip ?? 'Split'}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation()
                  actions.onSplit?.()
                }}
              >
                ⇆
              </button>
            ) : null}
          </div>
        )
        return (
          <span key={index} className="town-army-slot-tip-wrap">
            {maybeTip(tip, box, 'beside-right', true)}
          </span>
        )
      })}
      {Array.from({ length: padCount }, (_, index) => (
        <div
          key={`pad-${index}`}
          className="town-army-box town-army-slot town-army-slot-static town-army-slot-pad"
          aria-hidden={true}
        />
      ))}
      {trailingSlot}
    </div>
  )
}
