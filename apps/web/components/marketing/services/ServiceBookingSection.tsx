import React from "react";
import { Phone, Mail, ShieldCheck, Clock, MapPin } from "lucide-react";
import { Reveal } from "@/components/motion/Reveal";
import { ServiceBookingForm } from "./ServiceBookingForm";

export function ServiceBookingSection() {
  return (
    <section
      id="book-service"
      aria-labelledby="book-service-title"
      className="scroll-mt-24 py-16 md:py-24 border-b border-neutral-200/80 dark:border-neutral-800/80 bg-white dark:bg-neutral-950 transition-colors"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <Reveal>
          <div className="max-w-3xl mb-10 sm:mb-12">
            <span className="text-xs font-mono font-medium tracking-wider uppercase text-sky-700 dark:text-sky-400">
              04 / Book On-Site Engineer
            </span>
            <h2
              id="book-service-title"
              className="mt-2 text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-neutral-900 dark:text-white"
            >
              Schedule a Service Engineer at Your Location
            </h2>
            <p className="mt-3 text-base sm:text-lg text-neutral-600 dark:text-neutral-400 leading-relaxed">
              Submit your machine details below. Our field engineering desk will confirm your visit schedule and dispatch a certified technician directly to your worksite.
            </p>
          </div>
        </Reveal>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left Info Column */}
          <div className="lg:col-span-4 space-y-5">
            <Reveal delay={0}>
              <div className="p-6 rounded-2xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/25">
                <div className="flex items-center gap-2.5 text-emerald-800 dark:text-emerald-300 mb-2">
                  <ShieldCheck className="size-5 shrink-0" aria-hidden="true" />
                  <h3 className="text-sm font-mono font-semibold uppercase tracking-wider">
                    Warranty Guarantee
                  </h3>
                </div>
                <p className="text-sm text-neutral-800 dark:text-neutral-200 leading-relaxed">
                  Machines under active warranty receive <strong>free on-site service and engineer visits</strong>. Only replacement spare parts &amp; consumables cost is billed separately after approval.
                </p>
              </div>
            </Reveal>

            <Reveal delay={80}>
              <div className="p-6 rounded-2xl border border-neutral-200/90 dark:border-neutral-800/90 bg-neutral-50/70 dark:bg-neutral-900/60 space-y-4">
                <div className="flex items-start gap-3">
                  <MapPin className="size-5 text-sky-700 dark:text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-neutral-900 dark:text-white">
                      Client Location Dispatch
                    </p>
                    <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-0.5 leading-relaxed">
                      Certified engineers sent directly to industrial plants, warehouses, ports, and construction projects nationwide.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <Clock className="size-5 text-sky-700 dark:text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-neutral-900 dark:text-white">
                      Under 2-Hour Dispatch Confirmation
                    </p>
                    <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-0.5 leading-relaxed">
                      Mon – Sat, 8:00 AM – 8:00 PM IST coordination with priority escalation for urgent breakdowns.
                    </p>
                  </div>
                </div>

                <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5">
                  <p className="text-[11px] font-mono font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                    Direct Service &amp; Sales Support Desk
                  </p>
                  <a
                    href="tel:+919867732204"
                    className="flex items-center gap-2 text-sm font-mono font-semibold text-sky-700 dark:text-sky-400 hover:underline py-1"
                  >
                    <Phone className="size-4 shrink-0" aria-hidden="true" />
                    <span>+91 98677 32204</span>
                  </a>
                  <a
                    href="mailto:sale@reachinternational.co.in?subject=Machine%20Service%20Engineer%20Booking"
                    className="flex items-center gap-2 text-xs sm:text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:text-sky-700 dark:hover:text-sky-400 py-1 break-all"
                  >
                    <Mail className="size-4 shrink-0" aria-hidden="true" />
                    <span>sale@reachinternational.co.in</span>
                  </a>
                </div>
              </div>
            </Reveal>
          </div>

          {/* Right Form Column */}
          <Reveal delay={100} variant="scale" className="lg:col-span-8">
            <ServiceBookingForm />
          </Reveal>
        </div>
      </div>
    </section>
  );
}
