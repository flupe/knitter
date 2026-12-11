const MARGIN = 8

// Shows a popover at a viewport position, kept inside the window.
export function showAt(popover, x, y) {
  popover.style.left = `${x}px`
  popover.style.top = `${y}px`
  if (!popover.matches(':popover-open')) popover.showPopover()
  const box = popover.getBoundingClientRect()
  popover.style.left = `${Math.max(MARGIN, Math.min(x, innerWidth - box.width - MARGIN))}px`
  popover.style.top = `${Math.max(MARGIN, Math.min(y, innerHeight - box.height - MARGIN))}px`
}
