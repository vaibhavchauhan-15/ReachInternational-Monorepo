/**
 * Shared Container-Transform (Origin-Morph) Geometry Helpers
 * Platform-agnostic bounds, clip-path/transform, viewport clamping, and
 * crossfade window calculations used identically on Web and Native Mobile.
 */

export interface MorphOriginRect {
  x: number;
  y: number;
  width: number;
  height: number;
  borderRadius?: number;
  backgroundColor?: string;
  borderColor?: string;
  /** Optional plain label snapshotted from the trigger for Frame 0 ghost continuity */
  ghostLabel?: string;
}

export interface MorphViewportInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface MorphFlipOptions {
  minScale?: number;
  maxScale?: number;
  fallbackBorderRadius?: number;
}

export interface MorphFlipTransform {
  dx: number;
  dy: number;
  scale: number;
  scaleX: number;
  scaleY: number;
  originBorderRadius: number;
}

export interface PopoverMorphOrigin {
  /** Pivot X coordinate inside the popover box (0 .. popover.width) */
  originX: number;
  /** Pivot Y coordinate inside the popover box (0 .. popover.height) */
  originY: number;
  /** Offset from popover center in px — used for React Native pivot-compensated transforms */
  offsetFromCenterX: number;
  /** Offset from popover center in px — used for React Native pivot-compensated transforms */
  offsetFromCenterY: number;
  /** CSS `transform-origin` value (`<x>px <y>px`) */
  cssTransformOrigin: string;
}

export interface ContainerMorphOptions {
  targetBorderRadius?: number;
  fallbackOriginBorderRadius?: number;
  ghostFadeEnd?: number;
  contentFadeStart?: number;
  contentFadeEnd?: number;
  contentScaleFrom?: number;
  anchorX?: number;
  anchorY?: number;
}

export interface ContainerMorphFrame {
  /** Current morphed surface X in viewport/window coordinates */
  x: number;
  /** Current morphed surface Y in viewport/window coordinates */
  y: number;
  /** Current morphed surface width in px */
  width: number;
  /** Current morphed surface height in px */
  height: number;
  /** Interpolated corner radius in px (`originRadius -> targetRadius`) */
  borderRadius: number;
  /** GPU transform X offset relative to resting target box (`target.x`) for fixed Web clip-path mode */
  translateX: number;
  /** GPU transform Y offset relative to resting target box (`target.y`) for fixed Web clip-path mode */
  translateY: number;
  /** Top clip inset inside resting `(target.width x target.height)` box */
  insetTop: number;
  /** Right clip inset inside resting `(target.width x target.height)` box */
  insetRight: number;
  /** Bottom clip inset inside resting `(target.width x target.height)` box */
  insetBottom: number;
  /** Left clip inset inside resting `(target.width x target.height)` box */
  insetLeft: number;
  /** Ready CSS `clip-path: inset(tpx rpx bpx lpx round rpx)` string */
  cssClipPath: string;
  /** Trigger ghost opacity (1 -> 0 early during open) */
  ghostOpacity: number;
  /** Destination panel content opacity (0 -> 1 inside expanding shell) */
  contentOpacity: number;
  /** Subtle non-squashing destination entrance scale (contentScaleFrom -> 1) */
  contentScale: number;
}

export interface SafePopoverFrameOptions {
  preferredPlacement?:
    | 'bottom-right'
    | 'bottom-left'
    | 'bottom-center'
    | 'top-right'
    | 'top-left'
    | 'top-center'
    | 'auto';
  align?: 'left' | 'right' | 'center';
  autoFlip?: boolean;
  offsetPx?: number;
  edgePadding?: number;
  insets?: Partial<MorphViewportInsets>;
}

export interface SafePopoverFrame {
  x: number;
  y: number;
  width: number;
  height: number;
  placement: 'bottom' | 'top';
  anchorX: number;
  anchorY: number;
}

export function clampMorphValue(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function lerpMorphValue(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

export function isValidMorphRect(
  rect: Partial<MorphOriginRect> | null | undefined
): rect is MorphOriginRect {
  if (!rect) return false;
  return (
    typeof rect.x === 'number' &&
    typeof rect.y === 'number' &&
    typeof rect.width === 'number' &&
    typeof rect.height === 'number' &&
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

/**
 * Checks whether a measured trigger rect still has meaningful visibility inside the
 * current viewport/window. When scrolled completely off-screen, overlays fall back to
 * a clean opacity fade on close instead of shrinking toward an off-screen point.
 */
export function isMorphOriginInViewport(
  rect: MorphOriginRect | null | undefined,
  viewportWidth: number,
  viewportHeight: number,
  minVisibleFraction = 0.2
): boolean {
  if (!isValidMorphRect(rect) || viewportWidth <= 0 || viewportHeight <= 0) {
    return false;
  }

  const interLeft = Math.max(0, rect.x);
  const interTop = Math.max(0, rect.y);
  const interRight = Math.min(viewportWidth, rect.x + rect.width);
  const interBottom = Math.min(viewportHeight, rect.y + rect.height);

  if (interRight <= interLeft || interBottom <= interTop) {
    return false;
  }

  const visibleArea = (interRight - interLeft) * (interBottom - interTop);
  const totalArea = rect.width * rect.height;
  return visibleArea / totalArea >= minVisibleFraction;
}

/**
 * Computes normalized `(anchorX, anchorY)` in `[0, 1]` representing which edge/point
 * inside the resting `target` box best aligns visually with `origin`.
 */
export function computeContainerMorphAnchor(
  origin: MorphOriginRect,
  target: MorphOriginRect
): { anchorX: number; anchorY: number } {
  const safeTargetW = Math.max(1, target.width);
  const safeTargetH = Math.max(1, target.height);
  const originCx = origin.x + origin.width / 2;
  const originCy = origin.y + origin.height / 2;

  return {
    anchorX: clampMorphValue((originCx - target.x) / safeTargetW, 0, 1),
    anchorY: clampMorphValue((originCy - target.y) / safeTargetH, 0, 1),
  };
}

/**
 * Computes pure GPU Container-Transform frame values for normalized spring progress `p`.
 *
 * Notice how Web avoids all DOM layout work: the outer element remains fixed at resting
 * `(target.x, target.y, target.width, target.height)`, clipped via CSS `clipPath` and
 * shifted via GPU `translate3d(translateX, translateY, 0)` so the clipped rectangle
 * maps pixel-for-pixel from `origin` (`p = 0`) to `target` (`p = 1`) without
 * squashing text or reflowing any DOM subtree.
 */
export function computeContainerMorphFrame(
  origin: MorphOriginRect,
  target: MorphOriginRect,
  progress: number,
  options: ContainerMorphOptions = {}
): ContainerMorphFrame {
  const p = clampMorphValue(progress, 0, 1.04);
  const targetW = Math.max(1, target.width);
  const targetH = Math.max(1, target.height);
  const targetRadius = options.targetBorderRadius ?? target.borderRadius ?? 16;
  const originRadius =
    typeof origin.borderRadius === 'number' && Number.isFinite(origin.borderRadius)
      ? Math.max(0, origin.borderRadius)
      : (options.fallbackOriginBorderRadius ?? 12);

  const curX = lerpMorphValue(origin.x, target.x, p);
  const curY = lerpMorphValue(origin.y, target.y, p);
  const curW = Math.max(1, Math.min(targetW, lerpMorphValue(origin.width, targetW, p)));
  const curH = Math.max(1, Math.min(targetH, lerpMorphValue(origin.height, targetH, p)));
  const maxAllowedRadius = Math.max(0, Math.min(curW, curH) / 2);
  const curRadius = clampMorphValue(
    lerpMorphValue(originRadius, targetRadius, Math.min(1, p)),
    0,
    maxAllowedRadius
  );

  const autoAnchor = computeContainerMorphAnchor(origin, target);
  const ax = clampMorphValue(options.anchorX ?? autoAnchor.anchorX, 0, 1);
  const ay = clampMorphValue(options.anchorY ?? autoAnchor.anchorY, 0, 1);

  const dw = Math.max(0, targetW - curW);
  const dh = Math.max(0, targetH - curH);

  const insetLeft = dw * ax;
  const insetRight = dw * (1 - ax);
  const insetTop = dh * ay;
  const insetBottom = dh * (1 - ay);

  // Translate the resting box so local (insetLeft, insetTop) sits on viewport (curX, curY)
  const translateX = curX - (target.x + insetLeft);
  const translateY = curY - (target.y + insetTop);

  const ghostFadeEnd = options.ghostFadeEnd ?? 0.28;
  const fadeStart = options.contentFadeStart ?? 0.16;
  const fadeEnd = options.contentFadeEnd ?? 0.78;
  const scaleFrom = options.contentScaleFrom ?? 0.96;

  const pClamped = clampMorphValue(p, 0, 1);
  const ghostOpacity =
    ghostFadeEnd <= 0
      ? 0
      : clampMorphValue(1 - pClamped / ghostFadeEnd, 0, 1);

  const contentRange = Math.max(0.01, fadeEnd - fadeStart);
  const contentOpacity = clampMorphValue((pClamped - fadeStart) / contentRange, 0, 1);
  const contentScale = lerpMorphValue(
    scaleFrom,
    1,
    clampMorphValue((pClamped - fadeStart * 0.5) / Math.max(0.01, 1 - fadeStart * 0.5), 0, 1)
  );

  const rT = Math.round(insetTop * 100) / 100;
  const rR = Math.round(insetRight * 100) / 100;
  const rB = Math.round(insetBottom * 100) / 100;
  const rL = Math.round(insetLeft * 100) / 100;
  const rRad = Math.round(curRadius * 100) / 100;

  return {
    x: Math.round(curX * 100) / 100,
    y: Math.round(curY * 100) / 100,
    width: Math.round(curW * 100) / 100,
    height: Math.round(curH * 100) / 100,
    borderRadius: rRad,
    translateX: Math.round(translateX * 100) / 100,
    translateY: Math.round(translateY * 100) / 100,
    insetTop: rT,
    insetRight: rR,
    insetBottom: rB,
    insetLeft: rL,
    cssClipPath: `inset(${rT}px ${rR}px ${rB}px ${rL}px round ${rRad}px)`,
    ghostOpacity: Math.round(ghostOpacity * 1000) / 1000,
    contentOpacity: Math.round(contentOpacity * 1000) / 1000,
    contentScale: Math.round(contentScale * 1000) / 1000,
  };
}

/**
 * Clamps an anchored popover/menu rectangle cleanly inside safe viewport bounds,
 * respecting narrow 320px viewports, landscape phone heights, notch insets, and open keyboards.
 */
export function computeSafePopoverFrame(
  trigger: MorphOriginRect,
  desiredWidth: number,
  desiredHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  options: SafePopoverFrameOptions = {}
): SafePopoverFrame {
  const edgePad = options.edgePadding ?? 8;
  const offsetPx = options.offsetPx ?? 6;
  const insets = options.insets;

  const safeLeft = (insets?.left ?? 0) > 0 ? insets!.left! + edgePad : edgePad;
  const safeRight =
    viewportWidth - ((insets?.right ?? 0) > 0 ? insets!.right! + edgePad : edgePad);
  const safeTop = (insets?.top ?? 0) > 0 ? insets!.top! + edgePad : edgePad;
  const safeBottom =
    viewportHeight - ((insets?.bottom ?? 0) > 0 ? insets!.bottom! + edgePad : edgePad);

  const availW = Math.max(120, safeRight - safeLeft);
  const availH = Math.max(100, safeBottom - safeTop);

  const width = Math.min(desiredWidth, availW);
  const height = Math.min(desiredHeight, availH);

  const spaceBelow = safeBottom - (trigger.y + trigger.height + offsetPx);
  const spaceAbove = trigger.y - offsetPx - safeTop;
  const preferTop =
    options.preferredPlacement === 'top-left' ||
    options.preferredPlacement === 'top-right' ||
    options.preferredPlacement === 'top-center';
  const canFlip =
    options.autoFlip ??
    (options.preferredPlacement === undefined || options.preferredPlacement === 'auto');
  const openAbove = preferTop
    ? canFlip
      ? !(spaceAbove < height && spaceBelow > spaceAbove)
      : true
    : canFlip && spaceBelow < height && spaceAbove > spaceBelow;

  const placement: 'bottom' | 'top' = openAbove ? 'top' : 'bottom';
  const rawY = openAbove
    ? trigger.y - offsetPx - height
    : trigger.y + trigger.height + offsetPx;
  const y = clampMorphValue(rawY, safeTop, Math.max(safeTop, safeBottom - height));

  const resolvedAlign: 'left' | 'right' | 'center' =
    options.align ??
    (options.preferredPlacement === 'bottom-left' || options.preferredPlacement === 'top-left'
      ? 'left'
      : options.preferredPlacement === 'bottom-center' || options.preferredPlacement === 'top-center'
        ? 'center'
        : 'right');
  const rawX =
    resolvedAlign === 'left'
      ? trigger.x
      : resolvedAlign === 'center'
        ? trigger.x + (trigger.width - width) / 2
        : trigger.x + trigger.width - width;
  const x = clampMorphValue(rawX, safeLeft, Math.max(safeLeft, safeRight - width));

  const anchor = computeContainerMorphAnchor(trigger, { x, y, width, height });

  return {
    x: Math.round(x * 100) / 100,
    y: Math.round(y * 100) / 100,
    width: Math.round(width * 100) / 100,
    height: Math.round(height * 100) / 100,
    placement,
    anchorX: anchor.anchorX,
    anchorY: placement === 'bottom' ? 0 : 1,
  };
}

/**
 * Legacy helper retained for backward compatibility with existing callers/tests.
 */
export function computeMorphFlipTransform(
  origin: MorphOriginRect,
  target: MorphOriginRect,
  options: MorphFlipOptions = {}
): MorphFlipTransform {
  const minScale = options.minScale ?? 0.36;
  const maxScale = options.maxScale ?? 0.94;
  const safeTargetW = Math.max(1, target.width);
  const safeTargetH = Math.max(1, target.height);

  const originCenterX = origin.x + origin.width / 2;
  const originCenterY = origin.y + origin.height / 2;
  const targetCenterX = target.x + safeTargetW / 2;
  const targetCenterY = target.y + safeTargetH / 2;

  const rawScaleX = clampMorphValue(origin.width / safeTargetW, minScale, maxScale);
  const rawScaleY = clampMorphValue(origin.height / safeTargetH, minScale, maxScale);
  const geometric = Math.sqrt(rawScaleX * rawScaleY);
  const scale = clampMorphValue(geometric, minScale, maxScale);

  return {
    dx: Math.round((originCenterX - targetCenterX) * 100) / 100,
    dy: Math.round((originCenterY - targetCenterY) * 100) / 100,
    scale: Math.round(scale * 1000) / 1000,
    scaleX: Math.round(rawScaleX * 1000) / 1000,
    scaleY: Math.round(rawScaleY * 1000) / 1000,
    originBorderRadius:
      typeof origin.borderRadius === 'number' && Number.isFinite(origin.borderRadius)
        ? Math.max(0, origin.borderRadius)
        : (options.fallbackBorderRadius ?? 12),
  };
}

export function computePopoverMorphOrigin(
  trigger: MorphOriginRect,
  popover: MorphOriginRect
): PopoverMorphOrigin {
  const safeW = Math.max(1, popover.width);
  const safeH = Math.max(1, popover.height);

  const triggerCenterX = trigger.x + trigger.width / 2;
  const triggerCenterY = trigger.y + trigger.height / 2;

  const originX = clampMorphValue(triggerCenterX - popover.x, 0, safeW);
  const originY = clampMorphValue(triggerCenterY - popover.y, 0, safeH);

  const offsetFromCenterX = originX - safeW / 2;
  const offsetFromCenterY = originY - safeH / 2;

  return {
    originX: Math.round(originX * 100) / 100,
    originY: Math.round(originY * 100) / 100,
    offsetFromCenterX: Math.round(offsetFromCenterX * 100) / 100,
    offsetFromCenterY: Math.round(offsetFromCenterY * 100) / 100,
    cssTransformOrigin: `${Math.round(originX)}px ${Math.round(originY)}px`,
  };
}

export function computePivotScaleTranslation(
  scale: number,
  offsetFromCenterX: number,
  offsetFromCenterY: number
): { translateX: number; translateY: number } {
  const factor = 1 - scale;
  return {
    translateX: factor * offsetFromCenterX,
    translateY: factor * offsetFromCenterY,
  };
}
