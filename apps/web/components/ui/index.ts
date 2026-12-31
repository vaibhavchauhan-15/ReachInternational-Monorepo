/**
 * ReachInternational Centralized UI Design System — Single Canonical Barrel
 * All shared UI components, form controls, date/time pickers, tables, filters,
 * export controls, modals, navigation, and layout primitives.
 */

// 1. Buttons
export { Button, type ButtonProps, type ButtonVariant, type ButtonSize } from "./Button";
export { IconButton, type IconButtonProps } from "./IconButton";
export { LiquidMetalButton, LiquidMetalButtonDemo, type LiquidMetalButtonProps } from "./liquid-metal-button";

// 2. Form Controls & Inputs
export { Input } from "./Input";
export { PasswordInput, type PasswordInputProps } from "./PasswordInput";
export { NumberInput, type NumberInputProps } from "./NumberInput";
export { Textarea, type TextareaProps } from "./Textarea";
export { Select, type SelectOption, type SelectProps } from "./Select";
export { SearchableSelect, type SearchableSelectProps } from "./SearchableSelect";
export { MultiSelect, type MultiSelectOption, type MultiSelectProps } from "./MultiSelect";
export { Checkbox, type CheckboxProps } from "./Checkbox";
export { Radio, RadioGroup, type RadioProps, type RadioGroupProps } from "./Radio";
export { Switch, type SwitchProps } from "./Switch";
export {
  FormField,
  Label,
  HelperText,
  ErrorMessage,
  type FormFieldProps,
  type LabelProps,
  type HelperTextProps,
  type ErrorMessageProps,
} from "./FormField";

// 3. Domain Specialized Selectors
export { MachineSelect, type MachineSelectProps, type MachineSelectItem } from "./MachineSelect";
export { ClientSelect, type ClientSelectProps, type ClientSelectItem } from "./ClientSelect";
export { UserSelect, type UserSelectProps, type UserSelectItem } from "./UserSelect";
export { MultiUserSelect, type MultiUserSelectProps, type MultiUserSelectItem } from "./MultiUserSelect";

// 4. Date & Time Components
export {
  CustomDatePicker,
  getDayTooltip,
  type CustomDatePickerProps,
  type CustomDatePickerSelectionMode,
  type CustomDatePickerActiveMode,
  type CustomDatePickerVariant,
  type DateRange,
} from "./CustomDatePicker";
export { CustomTimePicker, TimeInput, type CustomTimePickerProps, type TimeInputProps } from "./CustomTimePicker";
export { DateTimePicker, type DateTimePickerProps } from "./DateTimePicker";
export { MonthSelect, type MonthSelectProps } from "./MonthSelect";


// 5. Search & Filtering Controls
export { SearchBox, type SearchBoxProps } from "./SearchBox";
export { FilterToolbar, type FilterToolbarProps } from "./FilterToolbar";
export { FilterDropdown, type FilterDropdownOption, type FilterDropdownProps } from "./FilterDropdown";
export { SortControl, type SortControlProps } from "./SortControl";
export { FilterChips, type FilterChipsProps, type FilterChipItem } from "./FilterChips";
export { Highlight, highlightText, type HighlightProps } from "./Highlight";

// 6. Tables & Data Display
export {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  Pagination,
  type PaginationProps,
  PageSizeSelect,
  type PageSizeSelectProps,
} from "./Table";
export { EnterpriseTable, CopyCell, type ColumnDef, type TableDensity } from "./EnterpriseTable";
export { DataTable, type DataTableProps } from "./DataTable";
export { EmptyState, type EmptyStateProps, type EmptyStateVariant } from "./EmptyState";
export {
  Skeleton,
  SkeletonHeader,
  SkeletonKPI,
  SkeletonTable,
  SkeletonChartCard,
  DashboardSkeleton,
  MachinesSkeleton,
  MachineDetailSkeleton,
  NotificationsSkeleton,
  ServicesSkeleton,
  UsersSkeleton,
  OperationsSkeleton,
  ClientsSkeleton,
  AttendanceSkeleton,
  AttendanceTableSkeletonRows,
  AttendanceMobileCardSkeleton,
  SettingsSkeleton,
  DetailPageSkeleton,
} from "./Skeleton";

// 7. Export Controls
export { ExportButton, type ExportButtonProps, type ExportFormat } from "./ExportButton";
export { ExportDropdown, type ExportDropdownProps } from "./ExportDropdown";

// 8. Dialogs, Modals & Feedback
export { Modal, type ModalProps } from "./Modal";
export {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogClose,
  DialogFooter,
  DialogOverlay,
  DialogPortal,
  type DialogContentProps,
  type DialogFrom,
} from "./Dialog";
export { ConfirmationDialog } from "./ConfirmationDialog";
export { Alert, type AlertProps, type AlertVariant } from "./Alert";
export { ErrorState, type ErrorStateProps } from "./ErrorState";
export { Drawer, type DrawerProps } from "./Drawer";
export {
  ActionDrawer,
  ActionDrawerTrigger,
  type ActionDrawerProps,
  type ActionDrawerTriggerProps,
} from "./ActionDrawer";
export { ToastProvider, useToast } from "./Toast";
export { Spinner, FullPageSpinner } from "./Spinner";
export {
  TooltipProvider,
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipWrapper,
  InfoTooltip,
  MetricTooltip,
  SidebarTooltip,
  TruncatedTooltip,
} from "./Tooltip";

// 9. Navigation & Layout
export { PageHeader } from "./PageHeader";
export { Card, CardHeader } from "./Card";
export { Tabs, type TabsProps, type TabItem } from "./Tabs";
export {
  SegmentedToggle,
  type SegmentedToggleItem,
  type SegmentedToggleProps,
  type SegmentedToggleSize,
} from "./SegmentedToggle";
export { Breadcrumb, type BreadcrumbProps, type BreadcrumbItem } from "./Breadcrumb";
export {
  PageContainer,
  Section,
  Stack,
  Grid,
  type PageContainerProps,
  type SectionProps,
  type StackProps,
  type GridProps,
} from "./Container";
export { Badge } from "./Badge";
export { MetricCard } from "./MetricCard";
export { KPICard, type KPICardProps, type KPIVariant } from "./KPICard";
export { KPIGrid, type KPIGridProps } from "./KPIGrid";
export { ICONS, getIcon, type IconName } from "./icon-map";
export { Sparkline } from "./Sparkline";
export { CommandPalette } from "./CommandPalette";
export { RefreshButton } from "./RefreshButton";
export { PullToRefresh, usePullToRefresh, type PullToRefreshProps } from "./PullToRefresh";
export {
  Avatar,
  AvatarImage,
  AvatarFallback,
  AvatarGroup,
  GroupAvatar,
  AvatarStack,
  type AvatarProps,
  type AvatarGroupProps,
  type AvatarGroupItem,
  type AvatarSize,
  type AvatarStatus,
} from "./Avatar";
export {
  SidebarProvider,
  Sidebar,
  SidebarHeader,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarMenuSub,
  SidebarMenuSubItem,
  SidebarMenuSubButton,
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
  useSidebar,
  SIDEBAR_WIDTH_EXPANDED,
  SIDEBAR_WIDTH_COLLAPSED,
} from "./Sidebar";

// 10. Motion & Animation
export {
  FadeIn,
  SlideUp,
  ScaleIn,
  StaggerChildren,
  StaggerItem,
  AnimatedCounter,
  AnimatedBadge,
  AnimatedProgress,
  AnimatePresence,
  MotionCollapse,
  useRetainedValue,
  type MotionCollapseProps,
  MotionTabGroup,
  MotionTabPanel,
  MotionDirectionalContent,
} from "./Motion";
export {
  captureMorphOrigin,
  resolveMorphOriginRect,
  hideMorphSourceElement,
  restoreMorphSourceElement,
  restoreAllMorphSourceElements,
  useMorphOrigin,
  MorphOverlaySurface,
  MorphPopoverSurface,
  MorphExpandable,
  type MorphOriginHandle,
  type MorphOriginSource,
  type MorphOverlaySurfaceProps,
  type MorphPopoverSurfaceProps,
  type MorphExpandableProps,
} from "./MorphSurface";
export { AnimateIcon, AnimatedIcon, createAnimatedIcon, InteractiveIcon, getIconInteractionClass } from "./AnimatedIcon";
export type {
  IconAnimationVariant,
  IconInteractionVariant,
  IconTrigger,
  AnimateIconProps,
  AnimatedIconProps,
  InteractiveIconProps,
} from "./AnimatedIcon";

// 11. Branding
export { Logo, ReachLogo, type ReachLogoProps, ReachInternationalLogo, ScissorLiftLogoIcon, type LogoProps } from "./Logo";
export { BRAND_ASSETS, BRAND_NAME, BRAND_TAGLINE } from "@/lib/brand";

// 12. Scroll Cloud Fade Effect
export { ScrollCloud } from "./ScrollCloud";


// 13. Infinite Sliders & Carousels
export { InfiniteSlider, type InfiniteSliderProps } from "./infinite-slider";

// 14. Accordions
export {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
  type AccordionVariant,
  type AccordionIndicator,
} from "./Accordion";

// 15. Icons
export { WhatsAppIcon, type WhatsAppIconProps } from "./WhatsAppIcon";

// 16. Reusable Domain Inputs
export {
  ShiftCardSelector,
  type ShiftCardSelectorProps,
} from "../operations/entry/ShiftCardSelector";

