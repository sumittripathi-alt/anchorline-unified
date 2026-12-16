---
name: "Anchorline Capital"
description: "High-trust institutional FinTech design system for Anchorline Capital, an autonomous news-driven AI paper-trading and portfolio governance platform."
---

## Overview

Anchorline Capital is an institutional portfolio governance and AI paper-trading platform built for a Coimbatore multi-family office managing 14 client families. The visual language embodies **quiet institutional authority**: crisp pure-white cards resting on a cool alabaster canvas, hairline borders, generous breathing room, and disciplined typographic hierarchy.

- **Audience:** Chief Investment Officer (Karthik), Principal Owner (Mr Anand), and Family Representatives (`FAM-01`).
- **Design Style:** Modern AI CFO / Institutional FinTech Minimalism — clean segmented micro-progress bars, restrained area/bar equity curves, tabular monospace figures, and zero retail/casino trading clutter.
- **Theme Polarity:** Light Mode (cool alabaster `#F6F7F9` with `#FFFFFF` cards and `#1E3A5F` navy accents) is the active DEFAULT theme, paired with a Dark Mode toggle (neutral carbon-black `#0D0D0F` with `#151517` cards and `#22C55E` emerald accents).

## Colors

The palette pairs **Pure Neutral Carbon** (`#0D0D0F`, `#151517`, `#1D1D21`, `#26262A`) with crisp **Pure White** (`#FFFFFF`) primary CTAs and **Vibrant Emerald** (`#22C55E`), **Warm Amber** (`#F59E0B`), and **Soft Crimson** (`#EF4444` / `#F87171`) semantic accents.

```yaml
colors:
  navy: "#1E3A5F"
  emerald: "#059669"
  amber: "#D97706"
  crimson: "#DC2626"
  emerald-bright: "#22C55E"
  amber-bright: "#F59E0B"
  crimson-bright: "#F87171"
  emerald-ink: "#005137"
  emerald-tint: "#ECFDF5"
  emerald-dark-tint: "#132A1C"
  amber-ink: "#6E3900"
  amber-tint: "#FFFBEB"
  amber-dark-tint: "#2A1F0D"
  crimson-ink: "#93000B"
  crimson-tint: "#FEF2F2"
  crimson-dark-tint: "#2B1416"
  navy-tint: "#EBF1FF"
  navy-dark-tint: "#222226"
  light:
    primary: "#1E3A5F"
    on-primary: "#FFFFFF"
    primary-container: "#EBF1FF"
    on-primary-container: "#133155"
    surface: "#F6F7F9"
    surface-card: "#FFFFFF"
    surface-subtle: "#F1F5F9"
    surface-hover: "#F8FAFC"
    on-surface: "#0F172A"
    on-surface-secondary: "#475569"
    on-surface-muted: "#64748B"
    outline: "#E5E7EB"
    outline-strong: "#CBD5E1"
  dark:
    primary: "#FFFFFF"
    on-primary: "#09090B"
    primary-container: "#222226"
    on-primary-container: "#FFFFFF"
    surface: "#0D0D0F"
    surface-card: "#151517"
    surface-subtle: "#1D1D21"
    surface-hover: "#222226"
    ask-card: "#18181B"
    tick-inactive: "#2A2A2F"
    on-surface: "#F5F5F7"
    on-surface-secondary: "#A1A1AA"
    on-surface-muted: "#71717A"
    outline: "#26262A"
    outline-strong: "#323238"
```

## Typography

**Inter** handles all navigation, headings, and governance prose with crisp geometric clarity. **JetBrains Mono** is paired for every currency amount (`$` and `₹`), percentage, basis point, timestamp, ticker, and SHA-256 hash, always rendered with `tabular-nums` so columns align vertically.

```yaml
typography:
  display-lg:
    fontFamily: "Inter"
    fontSize: 28px
    fontWeight: 600
    lineHeight: 34px
    letterSpacing: -0.4px
  headline-lg:
    fontFamily: "Inter"
    fontSize: 20px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: "Inter"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.15px
  headline-sm:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0px
  body-md:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
  label-md:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Inter"
    fontSize: 11px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0.25px
  mono-xl:
    fontFamily: "JetBrains Mono"
    fontSize: 22px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.3px
  mono-lg:
    fontFamily: "JetBrains Mono"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: -0.15px
  mono-md:
    fontFamily: "JetBrains Mono"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
  mono-sm:
    fontFamily: "JetBrains Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
  mono-xs:
    fontFamily: "JetBrains Mono"
    fontSize: 11px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0.1px
```

## Layout & Spacing

The application uses a persistent **240px left sidebar** and a **60px top header bar** framing a fluid main content grid (capped at `1440px` max-width on wide monitors) with `24px` page padding and `16px`–`20px` card grid gutters. A strict `4px` base step governs all spacing.

```yaml
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 20px
  2xl: 24px
  3xl: 32px
  section: 24px
```

## Elevation & Depth

Hierarchy is established primarily through **surface contrast** (`#FFFFFF` cards over `#F6F7F9` canvas) and crisp **`1px solid #E5E7EB` borders**, paired with a subtle ambient elevation shadow (`0 1px 2px rgba(15, 23, 42, 0.04)`). Slide-over drawers (such as the AI Reasoning Drawer) use a deeper institutional shadow and backdrop scrim without blur.

## Shapes

Corners are crisp and restrained—never pill-bloated on cards or tables. Cards use `8px` (`md`), interactive buttons and inputs use `6px` (`DEFAULT`), micro-bars and badges use `4px` (`sm`), and status pills use `9999px` (`full`).

```yaml
rounded:
  sm: 4px
  DEFAULT: 6px
  md: 8px
  lg: 12px
  full: 9999px
```

## Motion & Micro-interaction

Interactions are crisp, mechanical, and immediate. Hover and filter transitions complete in `120ms`, while the slide-over AI Reasoning Drawer enters over `220ms` with smooth deceleration. Nothing loops or pulses unnecessarily.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  drawer-enter:
    duration: 220ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  drawer-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone:** Direct, factual, fiduciary, and calm. No hype, no exclamation marks, no retail-trading slang.
- **Capitalisation:** Title Case for navigation items, card headers, and primary CTAs; Sentence case for reasoning notes and status descriptions; ALL CAPS only for compact classification chips (`PAPER ONLY · ALPACA`, `HIGH`, `SEC 8-K`).
- **Numbers & Dates:** Always show USD `$` with two decimals for portfolio equity (`$104,280.50`), INR `₹` in Lakhs/Crores or whole rupees for family office context (`₹88.12L`), percentages with explicit sign (`+4.28%`), and IST/EST timestamps in `JetBrains Mono`.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Drawer** → `@components/drawer.html` — `drawer-left`
- **Table** → `@components/table.html` — `table-standard`, `table-interactive`, `table-selectable`
