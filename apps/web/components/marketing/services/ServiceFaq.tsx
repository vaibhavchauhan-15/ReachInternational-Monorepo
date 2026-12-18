import React from "react";
import { servicesContent } from "@/lib/services/content";
import { Reveal } from "@/components/motion/Reveal";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/Accordion";

export function ServiceFaq() {
  return (
    <section
      id="service-faq"
      aria-labelledby="service-faq-title"
      className="section-content-visibility py-16 md:py-20 border-b border-neutral-200/80 dark:border-neutral-800/80 bg-neutral-50/50 dark:bg-neutral-950/40 transition-colors"
    >
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
        <Reveal className="text-center mb-8 sm:mb-10">
          <span className="text-xs font-mono font-medium tracking-wider uppercase text-sky-700 dark:text-sky-400">
            05 / Service &amp; Warranty FAQs
          </span>
          <h2
            id="service-faq-title"
            className="mt-2 text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-neutral-900 dark:text-white"
          >
            Common Questions About Machine Service
          </h2>
        </Reveal>

        <Reveal delay={80} variant="scale">
          <Accordion type="single" collapsible variant="card">
            {servicesContent.faqs.map((faq, idx) => (
              <AccordionItem key={idx} value={`service-faq-${idx}`}>
                <AccordionTrigger>{faq.q}</AccordionTrigger>
                <AccordionContent>{faq.a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </Reveal>
      </div>
    </section>
  );
}
