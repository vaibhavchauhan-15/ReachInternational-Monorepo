import type {
  ServiceBookingType,
  ServiceEquipmentCategory,
  ServiceWarrantyStatus,
} from "@reachinternational/validation";

export interface ServiceCapabilityItem {
  slug: string;
  title: string;
  badge: string;
  text: string;
  icon: "ShieldCheck" | "Wrench" | "Zap" | "FileCheck2" | "Award";
  serviceType: ServiceBookingType;
}

export interface ServiceDispatchStep {
  step: string;
  title: string;
  description: string;
  icon: "ClipboardCheck" | "ShieldCheck" | "MapPin" | "CheckCircle2";
}

export interface ServiceFaqItem {
  q: string;
  a: string;
}

export const EQUIPMENT_CATEGORY_OPTIONS: Array<{
  value: ServiceEquipmentCategory;
  label: string;
}> = [
  { value: "boom_lift", label: "Boom Lift (Articulated / Telescopic)" },
  { value: "scissor_lift", label: "Scissor Lift (Electric / Rough Terrain)" },
  { value: "vertical_mast_lift", label: "Vertical Mast Lift" },
  { value: "forklift", label: "Forklift (Diesel / Electric / LPG)" },
  { value: "reach_truck", label: "Reach Truck / Warehouse Stacker" },
  { value: "material_lift", label: "Material Lift" },
  { value: "other", label: "Other Sold Machinery" },
];

export const WARRANTY_STATUS_OPTIONS: Array<{
  value: ServiceWarrantyStatus;
  label: string;
  shortNote: string;
  detailNote: string;
}> = [
  {
    value: "under_warranty",
    label: "Under Warranty",
    shortNote: "Free service · Parts excluded",
    detailNote:
      "Warranty Active: On-site engineer visit & service labor are FREE (₹0). Only replacement spare parts or consumables are billed separately after your approval.",
  },
  {
    value: "out_of_warranty",
    label: "Out of Warranty",
    shortNote: "Standard visit & parts",
    detailNote:
      "Standard Paid Service: Our coordinator will share transparent engineer visit, diagnostic, and genuine OEM spare parts estimates before dispatch.",
  },
  {
    value: "amc_contract",
    label: "AMC Contract",
    shortNote: "Priority SLA coverage",
    detailNote:
      "AMC Active: Priority field engineer dispatch governed by your Annual Maintenance Contract terms and scheduled PM intervals.",
  },
  {
    value: "not_sure",
    label: "Not Sure",
    shortNote: "Verify via serial no.",
    detailNote:
      "Share your machine serial number or purchase reference — our service desk will verify warranty eligibility before dispatching the engineer.",
  },
];

export const SERVICE_TYPE_OPTIONS: Array<{
  value: ServiceBookingType;
  label: string;
}> = [
  { value: "warranty_service", label: "Warranty Service (Free Labor, Parts Excluded)" },
  { value: "breakdown_repair", label: "On-Site Breakdown & Fault Repair" },
  { value: "preventive_maintenance", label: "Scheduled Preventive Maintenance (PM)" },
  { value: "amc_enquiry", label: "Annual Maintenance Contract (AMC)" },
  { value: "commissioning_inspection", label: "Commissioning, PDI & Safety Inspection" },
];

export const servicesContent = {
  hero: {
    headlineLine1: "Full Machine Service &",
    headlineLine2: "On-Site Engineer Dispatch",
    subStatement:
      "Complete after-sales technical service for every machine sold by Reach International. Machines under warranty receive free service & engineer visits (excluding spare parts cost) directly at your client location.",
    desktopImage: "/images/hero_fleet_desktop_v4.jpg",
    desktopAlt: "Reach International certified aerial work platform and material handling fleet",
    mobileImage: "/images/hero_boom_lift.jpg",
    mobileAlt: "Reach International service-ready telescopic boom lift at industrial site",
  },
  warranty: {
    eyebrow: "01 / Warranty & Transparent Pricing",
    heading: "Free Service Under Warranty. Zero Hidden Charges.",
    leadStatement:
      "We stand behind every machine we sell with dedicated field engineers sent straight to your site.",
    supportingCopy:
      "Whether your equipment is operating inside warranty or requires ongoing lifecycle maintenance, our service model keeps costs predictable and downtime minimal.",
    underWarrantyCard: {
      badge: "Under Warranty · Free Service",
      title: "100% Free Service & Engineer Visit",
      subtitle: "For sold machines within active Reach / OEM warranty coverage.",
      includedTitle: "Included at ₹0 Service Charge",
      included: [
        "On-site service engineer dispatch to your plant or worksite",
        "Complete mechanical, hydraulic & electrical diagnostics",
        "Warranty defect rectification & service labor charges",
        "Control system calibration & safety interlock verification",
      ],
      excludedTitle: "Transparent Exclusion",
      excludedNote:
        "Spare parts, wear-and-tear components, hydraulic hoses, filters, lubricants, and consumables cost are excluded and billed at genuine OEM rates only with your prior approval.",
    },
    outOfWarrantyCard: {
      badge: "Post-Warranty & AMC · Full Care",
      title: "Lifecycle Maintenance & AMC Plans",
      subtitle: "For machines beyond warranty or fleets seeking predictable annual uptime.",
      includedTitle: "What Our Field Team Delivers",
      included: [
        "On-demand breakdown engineer visits across India",
        "250 / 500 / 1000-hour Preventive Maintenance schedules",
        "Comprehensive & Non-Comprehensive AMC packages",
        "Genuine OEM parts sourcing & third-party load-test prep",
      ],
      noteTitle: "Upfront Commercial Clarity",
      noteText:
        "Engineer visit charges and spare part quotations are confirmed in writing prior to work execution — no surprise invoices.",
    },
  },
  capabilities: {
    eyebrow: "02 / Service Capabilities",
    heading: "Full After-Sales Support for Sold Machinery",
    subheading:
      "From warranty inspections to urgent site breakdowns, our certified engineers handle every AWP and MHE system.",
    items: [
      {
        slug: "warranty-service",
        title: "Warranty Service (Free Labor, Parts Excluded)",
        badge: "₹0 Service Labor",
        text: "Prompt on-site warranty servicing for sold boom lifts, scissor lifts, forklifts, and reach trucks. Engineer travel and labor are covered free under warranty; only replacement spare parts are chargeable.",
        icon: "ShieldCheck",
        serviceType: "warranty_service",
      },
      {
        slug: "breakdown-repair",
        title: "Emergency On-Site Breakdown Repair",
        badge: "Client Location Dispatch",
        text: "Our mobile service engineers travel directly to your factory, warehouse, or construction site equipped with OEM diagnostic tools to restore immobilized machinery quickly.",
        icon: "Zap",
        serviceType: "breakdown_repair",
      },
      {
        slug: "preventive-maintenance",
        title: "Preventive Maintenance & Calibration",
        badge: "250 / 500 / 1000 Hr PM",
        text: "Structured multi-point hydraulic pressure testing, boom/mast lubrication, battery & charger health checks, and tilt/overload sensor calibration to prevent unscheduled stops.",
        icon: "Wrench",
        serviceType: "preventive_maintenance",
      },
      {
        slug: "amc-contracts",
        title: "Annual Maintenance Contracts (AMC)",
        badge: "Priority Fleet SLA",
        text: "Custom annual service plans for purchased fleets with scheduled periodic inspections, priority breakdown engineer dispatch, and detailed digital maintenance logs.",
        icon: "FileCheck2",
        serviceType: "amc_enquiry",
      },
      {
        slug: "commissioning-pdi",
        title: "Commissioning, PDI & Operator Handover",
        badge: "OEM Certified",
        text: "Full Pre-Delivery Inspection (PDI), site commissioning checks, safety control orientation, and statutory inspection readiness for every newly delivered unit.",
        icon: "Award",
        serviceType: "commissioning_inspection",
      },
    ] satisfies ServiceCapabilityItem[],
  },
  process: {
    eyebrow: "03 / How Engineer Dispatch Works",
    heading: "From Service Booking to On-Site Resolution",
    subheading:
      "You never have to transport heavy machinery off your project site for routine service or troubleshooting.",
    slaHighlightTitle: "Pan-India Field Engineering Desk",
    slaHighlightText:
      "Every online service booking is reviewed within 2 business hours with warranty verification and nearest engineer scheduling.",
    steps: [
      {
        step: "Step 01",
        title: "Book Service Online or by Phone",
        description:
          "Share your machine model, serial number (if available), warranty status, issue summary, and client site address in the booking form below.",
        icon: "ClipboardCheck",
      },
      {
        step: "Step 02",
        title: "Warranty Verification & Engineer Allocation",
        description:
          "Our service coordinator verifies warranty coverage, confirms whether service labor is free (parts excluded), and assigns a certified AWP/MHE technician.",
        icon: "ShieldCheck",
      },
      {
        step: "Step 03",
        title: "Service Engineer Dispatched to Your Site",
        description:
          "Our engineer arrives at your client location with diagnostic equipment. If any spare part replacement is needed, a transparent OEM quote is shared for approval first.",
        icon: "MapPin",
      },
      {
        step: "Step 04",
        title: "Repair, Functional Testing & Handover",
        description:
          "We complete the repair, test all safety limit switches and hydraulic controls under load, and hand over a clean service summary.",
        icon: "CheckCircle2",
      },
    ] satisfies ServiceDispatchStep[],
  },
  supportedBrands: ["JLG", "Genie", "JCB", "Toyota", "Hyundai", "BYD"],
  faqs: [
    {
      q: "Is machine service really free if our sold machine is under warranty?",
      a: "Yes. If your purchased machine is within its active warranty period, Reach International provides full on-site service and field engineer labor free of charge. Only the cost of replacement spare parts, wear items, filters, oils, or consumables is excluded and billed transparently with your prior approval.",
    },
    {
      q: "Do you send a service engineer directly to our client site or factory location?",
      a: "Yes. Once you submit the Book Service Engineer form (or call our service desk), we schedule and dispatch an OEM-trained field service engineer directly to your project site, warehouse, or manufacturing plant anywhere across India.",
    },
    {
      q: "Which types of sold machines and OEM brands do you service?",
      a: "We service articulated and telescopic boom lifts, electric and rough-terrain scissor lifts, vertical mast lifts, counterbalanced diesel/electric/LPG forklifts, warehouse reach trucks, and material lifts across JLG, Genie, JCB, Toyota, Hyundai, BYD, and allied fleets.",
    },
    {
      q: "What if our machine is out of warranty or we need regular maintenance?",
      a: "Out-of-warranty machines receive the same on-site diagnostic and repair service on a transparent visit + labor + genuine spare parts basis. We also offer flexible Annual Maintenance Contracts (AMC) with scheduled preventive maintenance visits and priority breakdown dispatch.",
    },
    {
      q: "How quickly does Reach International respond after a service booking?",
      a: "Our service dispatch coordinators review all bookings within 2 business hours (Monday to Saturday, 8:00 AM – 8:00 PM IST) and confirm your engineer visit window based on site location and breakdown urgency.",
    },
  ] satisfies ServiceFaqItem[],
  cta: {
    eyebrow: "After-Sales Engineering Desk",
    heading: "Keep Your Sold Fleet Running at Peak Safety.",
    subheading:
      "Book a field service engineer online in under a minute, or speak directly with our technical support desk for urgent breakdown dispatch.",
    phoneDisplay: "+91 98677 32204",
    phoneTel: "+919867732204",
    email: "sale@reachinternational.co.in",
  },
};
