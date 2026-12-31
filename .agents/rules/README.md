# Antigravity Agent Behavioral & Cross-Platform Rules — `.agents/rules/`

This directory contains workspace-level customization rules for AI agents operating in the ReachInternational monorepo. These rules govern agent behavior, cross-platform parity, responsive layout enforcement, and multi-agent coordination.

## Rules Index

| Rule File | Focus Area | Key Mandates |
|---|---|---|
| [`agent_workflow_rules.md`](./agent_workflow_rules.md) | Task Workflow | Mandatory 7-phase execution flow, approval gates, trivial-change path & coding standards for every task |
| [`mandatory_rules_reading_and_enforcement.md`](./mandatory_rules_reading_and_enforcement.md) | Agent Entrypoint | Mandatory 8-step rule reading protocol required at the start of every session |
| [`multi_agent_engineering_team.md`](./multi_agent_engineering_team.md) | Multi-Agent Team | 5 specialized agent personas (Lead Architect, Web, Mobile, Database, QA) and coordination protocols |
| [`web_mobile_parity.md`](./web_mobile_parity.md) | Cross-Platform Parity | Zero-drift policy across all 8 parity dimensions (UI/UX, Behavior, Responsiveness, Design, Layout, Color, Theme, Typography) |
| [`web_mobile_ui_consistency.md`](./web_mobile_ui_consistency.md) | Visual Consistency | Strict Vercel Geist design tokens, 1px hairline borders, `#0284c7` sky blue, and bimodal border radius |
| [`global_responsive_design.md`](./global_responsive_design.md) | 3-Tier Viewports | Mobile (≤640px touch cards), Tablet (641–1023px 2-col grids), Desktop (≥1024px high-density tables) |
| [`responsive_cross_platform_design.md`](./responsive_cross_platform_design.md) | Responsive Design | Fluid typography, container constraints, touch targets (≥44px), and adaptive component trees |
| [`native_backend_architecture.md`](./native_backend_architecture.md) | Native Mobile Backend | TanStack Query server caching, hardware SecureStore tokens, offline mutation queue, and haptics |
| [`testing_standards_and_enforcement.md`](./testing_standards_and_enforcement.md) | QA Quality Gates | Mandatory adherence to centralized testing standards in `rules/testing/` |
| [`post_change_5_stage_ui_qa.md`](./post_change_5_stage_ui_qa.md) | 5-Stage UI/UX QA | Risk-tiered post-change UI/UX, Browser, Visual, Android Emulator/Maestro, and Accessibility & UX audit (`pnpm qa:ui`) |
| [`external_ui_component_theming.md`](./external_ui_component_theming.md) | External UI & MCPs | Tech-stack compatibility filter (`apps/web` + `apps/mobile`), connected MCPs/CLIs, and Geist theme normalization |
| [`find_the_selected_component_workflow.md`](./find_the_selected_component_workflow.md) | "Find the selected" | Triggered workflow to search all matching MCPs/registries/CLIs, import reusable code, normalize Geist tokens, and reuse |
| [`instabox_server_management.md`](./instabox_server_management.md) | InstaBox Ops | InstaBox MCP usage, approval gates for paid/production machines & public ports, snapshots, Next.js prod builds, Supabase credential security, health & log monitoring |

## Relationship to Monorepo Architecture

```text
AGENTS.md (Root Engineering Rules)
│
├── AI/RULES/                               ← 15 Authoritative System Rules (Architecture, Security, Performance)
├── rules/testing/                          ← 15 Centralized Monorepo Testing Standards (00–14)
├── security/                               ← 11 Security Baseline Documents
└── .agents/rules/                          ← YOU ARE HERE (Agent Behavioral & Cross-Platform Guidelines)
    └── .agents/skills/                     ← 44 Specialized Agent Skills
```
