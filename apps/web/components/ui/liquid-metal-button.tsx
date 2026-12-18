'use client'

import * as React from 'react'
import Link from 'next/link'
import { Sparkles } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { useReducedMotion } from 'framer-motion'
import { liquidMetalFragmentShader, ShaderMount } from '@paper-design/shaders'
import { cn } from '@/lib/utils'

export interface LiquidMetalButtonProps {
  label?: string
  href?: string
  onClick?: (e: React.MouseEvent<HTMLButtonElement | HTMLAnchorElement>) => void
  viewMode?: 'text' | 'icon'
  variant?: 'obsidian' | 'brand'
  icon?: React.ReactNode
  className?: string
  disabled?: boolean
  width?: number
  height?: number
  'aria-label'?: string
}

const PRESS_EASE = 'cubic-bezier(0.16, 1, 0.3, 1)'

export function LiquidMetalButton({
  label = 'Get Started',
  href,
  onClick,
  viewMode = 'text',
  variant = 'obsidian',
  icon,
  className,
  disabled = false,
  width: customWidth,
  height: customHeight,
  'aria-label': ariaLabel,
}: LiquidMetalButtonProps) {
  const [isHovered, setIsHovered] = useState(false)
  const [isPressed, setIsPressed] = useState(false)
  const shouldReduceMotion = useReducedMotion()
  const shaderRef = useRef<HTMLDivElement>(null)
  // biome-ignore lint/suspicious/noExplicitAny: ShaderMount from @paper-design/shaders
  const shaderMount = useRef<any>(null)
  const interactiveRef = useRef<HTMLButtonElement | HTMLAnchorElement | null>(null)
  const speedResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Compute ergonomic dimensions based on content
  const dimensions = useMemo(() => {
    const h = customHeight ?? 44
    const innerH = h - 4

    if (viewMode === 'icon') {
      const w = customWidth ?? h
      return {
        width: w,
        height: h,
        innerWidth: w - 4,
        innerHeight: innerH,
        shaderWidth: w,
        shaderHeight: h,
      }
    }

    // Dynamic width calculation based on text length + icon to prevent awkward truncation
    const hasIcon = Boolean(icon)
    const basePadding = hasIcon ? 48 : 36
    const calculatedWidth = Math.max(140, Math.round((label?.length || 10) * 8.2 + basePadding))
    const w = customWidth ?? calculatedWidth

    return {
      width: w,
      height: h,
      innerWidth: w - 4,
      innerHeight: innerH,
      shaderWidth: w,
      shaderHeight: h,
    }
  }, [viewMode, label, icon, customWidth, customHeight])

  // Mount WebGL liquid metal shader with consistent monochromatic platinum / mercury physics
  useEffect(() => {
    let isMounted = true
    const styleId = 'shader-canvas-style-exploded'

    if (!document.getElementById(styleId)) {
      const style = document.createElement('style')
      style.id = styleId
      style.textContent = `
        .shader-container-exploded canvas {
          width: 100% !important;
          height: 100% !important;
          display: block !important;
          position: absolute !important;
          top: 0 !important;
          left: 0 !important;
          border-radius: 100px !important;
          pointer-events: none !important;
        }
      `
      document.head.appendChild(style)
    }

    const loadShader = () => {
      try {
        if (!shaderRef.current || !isMounted) return

        if (shaderMount.current?.destroy) {
          shaderMount.current.destroy()
        }

        // Set consistent monochromatic liquid metal reflections (zero chromatic dispersion)
        shaderMount.current = new ShaderMount(
          shaderRef.current,
          liquidMetalFragmentShader,
          {
            u_repetition: 4,
            u_softness: 0.5,
            u_shiftRed: 0.0, // Consistent color: zero red-shift aberration
            u_shiftBlue: 0.0, // Consistent color: zero blue-shift aberration
            u_distortion: 0.08,
            u_contour: 0.25,
            u_angle: 45,
            u_scale: 8,
            u_shape: 1,
            u_offsetX: 0.1,
            u_offsetY: -0.1,
          },
          undefined,
          0.5 // Initial ambient fluid animation speed
        )
      } catch (error) {
        // Safe WebGL fallback (CSS provides visual styling)
        console.warn('[LiquidMetalButton] Shader init error:', error)
      }
    }

    loadShader()

    return () => {
      isMounted = false
      if (speedResetTimerRef.current) {
        clearTimeout(speedResetTimerRef.current)
        speedResetTimerRef.current = null
      }
      if (shaderMount.current?.destroy) {
        shaderMount.current.destroy()
        shaderMount.current = null
      }
    }
  }, [])

  const handleMouseEnter = useCallback(() => {
    if (disabled) return
    setIsHovered(true)
    shaderMount.current?.setSpeed?.(1.1)
  }, [disabled])

  const handleMouseLeave = useCallback(() => {
    setIsHovered(false)
    setIsPressed(false)
    shaderMount.current?.setSpeed?.(0.5)
  }, [])

  const triggerClickEffects = useCallback(
    (e: React.MouseEvent<HTMLButtonElement | HTMLAnchorElement>) => {
      if (disabled) {
        e.preventDefault()
        return
      }

      if (shaderMount.current?.setSpeed) {
        shaderMount.current.setSpeed(2.2)
        if (speedResetTimerRef.current) {
          clearTimeout(speedResetTimerRef.current)
        }
        speedResetTimerRef.current = setTimeout(() => {
          if (isHovered) {
            shaderMount.current?.setSpeed?.(1.1)
          } else {
            shaderMount.current?.setSpeed?.(0.5)
          }
        }, 320)
      }

      onClick?.(e)
    },
    [disabled, isHovered, onClick]
  )

  // Cohesive Color Schemes
  const isBrand = variant === 'brand'
  const innerGradient = isBrand
    ? 'linear-gradient(180deg, #0284c7 0%, #0369a1 100%)'
    : 'linear-gradient(180deg, #1c1c1f 0%, #0a0a0c 100%)'

  const innerBorder = isBrand
    ? '1px solid rgba(255, 255, 255, 0.25)'
    : '1px solid rgba(255, 255, 255, 0.12)'

  const innerShadow = isPressed
    ? 'inset 0px 2px 4px rgba(0, 0, 0, 0.55), inset 0px 1px 2px rgba(0, 0, 0, 0.45)'
    : isBrand
      ? 'inset 0px 1px 1px rgba(255, 255, 255, 0.35), 0px 2px 8px rgba(2, 132, 199, 0.3)'
      : 'inset 0px 1px 1px rgba(255, 255, 255, 0.16), 0px 2px 6px rgba(0, 0, 0, 0.4)'

  const containerShadow = isPressed
    ? '0px 0px 0px 1px rgba(255, 255, 255, 0.08), 0px 1px 2px 0px rgba(0, 0, 0, 0.4)'
    : isHovered
      ? isBrand
        ? '0px 0px 0px 1px rgba(14, 165, 233, 0.4), 0px 10px 24px -2px rgba(2, 132, 199, 0.45), 0px 4px 8px 0px rgba(0, 0, 0, 0.3)'
        : '0px 0px 0px 1px rgba(255, 255, 255, 0.22), 0px 12px 28px -4px rgba(0, 0, 0, 0.6), 0px 6px 12px 0px rgba(0, 0, 0, 0.3)'
      : isBrand
        ? '0px 0px 0px 1px rgba(2, 132, 199, 0.3), 0px 6px 16px -2px rgba(2, 132, 199, 0.3), 0px 2px 4px 0px rgba(0, 0, 0, 0.25)'
        : '0px 0px 0px 1px rgba(255, 255, 255, 0.1), 0px 6px 16px -2px rgba(0, 0, 0, 0.4), 0px 2px 4px 0px rgba(0, 0, 0, 0.2)'

  const pressTransform =
    isPressed && !shouldReduceMotion ? 'scale(0.98)' : 'scale(1)'
  const pressTransition = shouldReduceMotion
    ? 'none'
    : `transform 100ms ${PRESS_EASE}, opacity 100ms ${PRESS_EASE}`

  // Interactive Layer Props
  const interactiveStyle: React.CSSProperties = {
    position: 'absolute',
    top: 0,
    left: 0,
    width: `${dimensions.width}px`,
    height: `${dimensions.height}px`,
    background: 'transparent',
    border: 'none',
    cursor: disabled ? 'not-allowed' : 'pointer',
    outline: 'none',
    zIndex: 40,
    transformStyle: 'preserve-3d',
    transform: 'translateZ(25px)',
    overflow: 'hidden',
    borderRadius: '100px',
    WebkitTapHighlightColor: 'transparent',
    touchAction: 'manipulation',
  }

  const effectiveAriaLabel = ariaLabel || (viewMode === 'text' ? label : 'Action button')

  return (
    <div
      className={cn(
        'relative inline-block select-none',
        disabled && 'opacity-60 pointer-events-none',
        className
      )}
    >
      <div
        style={{
          perspective: '1000px',
          perspectiveOrigin: '50% 50%',
        }}
      >
        <div
          style={{
            position: 'relative',
            width: `${dimensions.width}px`,
            height: `${dimensions.height}px`,
            transformStyle: 'preserve-3d',
            transition: pressTransition,
            transform: pressTransform,
            opacity: isPressed ? 0.92 : 1,
          }}
        >
          {/* Layer 1: Typography & Icon Foreground (Luminous High-End White) */}
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: `${dimensions.width}px`,
              height: `${dimensions.height}px`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '7px',
              transformStyle: 'preserve-3d',
              transform: 'translateZ(20px)',
              zIndex: 30,
              pointerEvents: 'none',
              paddingLeft: viewMode === 'text' ? '14px' : '0',
              paddingRight: viewMode === 'text' ? '14px' : '0',
            }}
          >
            {viewMode === 'icon' && (
              <span
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#ffffff',
                  filter: 'drop-shadow(0px 1px 2px rgba(0, 0, 0, 0.7))',
                  transition: shouldReduceMotion ? 'none' : `transform 150ms ${PRESS_EASE}`,
                  transform: isHovered && !shouldReduceMotion ? 'scale(1.06)' : 'scale(1)',
                }}
              >
                {icon || <Sparkles size={16} />}
              </span>
            )}

            {viewMode === 'text' && (
              <>
                <span
                  style={{
                    fontSize: 'calc(13.5px * var(--font-scale, 1))',
                    color: '#ffffff',
                    fontWeight: 600,
                    letterSpacing: '-0.01em',
                    textShadow: '0px 1px 2px rgba(0, 0, 0, 0.8), 0px 0px 12px rgba(255, 255, 255, 0.2)',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {label}
                </span>
                {icon && (
                  <span
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#ffffff',
                      filter: 'drop-shadow(0px 1px 2px rgba(0, 0, 0, 0.7))',
                      transition: shouldReduceMotion ? 'none' : `transform 150ms ${PRESS_EASE}`,
                      transform: isHovered && !shouldReduceMotion ? 'translateX(2px)' : 'translateX(0)',
                    }}
                  >
                    {icon}
                  </span>
                )}
              </>
            )}
          </div>

          {/* Layer 2: Inner Core Pill Gradient */}
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: `${dimensions.width}px`,
              height: `${dimensions.height}px`,
              transformStyle: 'preserve-3d',
              transform: 'translateZ(10px)',
              zIndex: 20,
            }}
          >
            <div
              style={{
                width: `${dimensions.innerWidth}px`,
                height: `${dimensions.innerHeight}px`,
                margin: '2px',
                borderRadius: '100px',
                background: innerGradient,
                border: innerBorder,
                boxShadow: innerShadow,
                transition: shouldReduceMotion ? 'none' : `box-shadow 140ms ${PRESS_EASE}`,
              }}
            />
          </div>

          {/* Layer 3: Shader Perimeter Glow & Dynamic Fluid Reflection */}
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: `${dimensions.width}px`,
              height: `${dimensions.height}px`,
              transformStyle: 'preserve-3d',
              transform: 'translateZ(0px)',
              zIndex: 10,
            }}
          >
            <div
              style={{
                height: `${dimensions.height}px`,
                width: `${dimensions.width}px`,
                borderRadius: '100px',
                boxShadow: containerShadow,
                transition: shouldReduceMotion ? 'none' : `box-shadow 160ms ${PRESS_EASE}`,
                background: 'transparent',
              }}
            >
              <div
                ref={shaderRef}
                className="shader-container-exploded"
                style={{
                  borderRadius: '100px',
                  overflow: 'hidden',
                  position: 'relative',
                  width: `${dimensions.shaderWidth}px`,
                  maxWidth: `${dimensions.shaderWidth}px`,
                  height: `${dimensions.shaderHeight}px`,
                }}
              />
            </div>
          </div>

          {/* Layer 4: Interactive Anchor / Button Layer */}
          {href ? (
            <Link
              ref={interactiveRef as React.Ref<HTMLAnchorElement>}
              href={href}
              onClick={triggerClickEffects}
              onMouseEnter={handleMouseEnter}
              onMouseLeave={handleMouseLeave}
              onPointerDown={() => !disabled && setIsPressed(true)}
              onPointerUp={() => setIsPressed(false)}
              onPointerCancel={() => setIsPressed(false)}
              onBlur={() => setIsPressed(false)}
              style={interactiveStyle}
              aria-label={effectiveAriaLabel}
            />
          ) : (
            <button
              ref={interactiveRef as React.Ref<HTMLButtonElement>}
              type="button"
              onClick={triggerClickEffects}
              onMouseEnter={handleMouseEnter}
              onMouseLeave={handleMouseLeave}
              onPointerDown={() => !disabled && setIsPressed(true)}
              onPointerUp={() => setIsPressed(false)}
              onPointerCancel={() => setIsPressed(false)}
              onBlur={() => setIsPressed(false)}
              disabled={disabled}
              style={interactiveStyle}
              aria-label={effectiveAriaLabel}
            />
          )}
        </div>
      </div>
    </div>
  )
}

export function LiquidMetalButtonDemo() {
  return (
    <div className="flex flex-col items-center justify-center gap-8 p-8">
      <div className="flex items-center gap-8">
        <LiquidMetalButton label="Get Started" />
        <LiquidMetalButton viewMode="icon" />
      </div>
    </div>
  )
}

export default LiquidMetalButton
