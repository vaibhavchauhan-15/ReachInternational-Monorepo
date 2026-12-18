'use client'

import React from 'react'
import { useTheme } from '@/components/theme/ThemeProvider'
import { Button } from '@/components/marketing/ui/button'
import { haptics } from '@/lib/haptics'
import { Sun, Moon } from 'lucide-react'

export function ThemeToggle() {
  const { isDark, setTheme } = useTheme()

  return (
    <Button
      variant="ghost"
      size="icon"
      data-theme-toggle="true"
      aria-label={`Switch to ${isDark ? 'light' : 'dark'} theme`}
      className="relative size-10 rounded-full border-0 shadow-none hover:bg-[var(--surface-sunken)] active:scale-90 transition-[transform,background-color] duration-150 overflow-hidden cursor-pointer text-[var(--text-primary)]"
      onClick={(e) => {
        haptics.toggle(!isDark)
        setTheme(isDark ? 'light' : 'dark', e)
      }}
    >
      <Sun className="size-4.5 rotate-0 scale-100 opacity-100 transition-[transform,opacity] duration-200 dark:-rotate-90 dark:scale-0 dark:opacity-0" />
      <Moon className="absolute size-4.5 rotate-90 scale-0 opacity-0 transition-[transform,opacity] duration-200 dark:rotate-0 dark:scale-100 dark:opacity-100" />
    </Button>
  )
}
