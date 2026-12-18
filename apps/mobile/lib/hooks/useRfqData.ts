import { useQuery, useInfiniteQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { buildSmartSearchTokenClauses, sanitizeSearchInput } from '@reachinternational/utils';
import type {
  RfqListItem,
  QuoteRequest,
  QuoteRequestItem,
  RfqAttachment,
  RfqEvent,
  Quotation,
  QuotationItem,
  Company,
  Contact,
  BusinessProfile,
  RfqStatus,
  LostReason,
} from '@reachinternational/types';
import { rfqSubmissionSchema } from '@reachinternational/validation';
import type { z } from 'zod';
import { supabase } from '../supabase';

const PAGE_SIZE = 25;

export interface RfqDashboardStats {
  total_active: number;
  new_count: number;
  under_review_count: number;
  quotation_prepared_count: number;
  quotation_sent_count: number;
  converted_count: number;
  lost_count: number;
  on_hold_count: number;
  overdue_count: number;
}

export interface RfqDetail extends QuoteRequest {
  company: Company | null;
  contact: Contact;
  items: Array<
    QuoteRequestItem & {
      equipment?: { id: string; model_name: string; model_number: string; primary_image_url: string | null } | null;
      category?: { id: string; name: string } | null;
      brand?: { id: string; name: string } | null;
    }
  >;
  attachments: RfqAttachment[];
  events: RfqEvent[];
  assigned_user?: { id: string; full_name: string; email: string } | null;
  quotations: Array<
    Quotation & {
      items: QuotationItem[];
      subtotal_paise: number;
      tax_paise: number;
      total_paise: number;
    }
  >;
}

export interface CompanyWithRfqStats extends Company {
  rfq_count: number;
  last_rfq_at: string | null;
  primary_contact?: Contact | null;
}

function sanitizeSearch(input: string): string {
  return sanitizeSearchInput(input);
}

export function useRfqDashboardStats(enabled: boolean) {
  return useQuery<RfqDashboardStats>({
    queryKey: ['rfq', 'stats'],
    enabled,
    staleTime: 20_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('quote_requests')
        .select('id, status, follow_up_at')
        .is('deleted_at', null);

      if (error) throw new Error(error.message || 'Failed to load RFQ metrics');

      const now = Date.now();
      let totalActive = 0;
      let newCount = 0;
      let underReviewCount = 0;
      let quotationPreparedCount = 0;
      let quotationSentCount = 0;
      let convertedCount = 0;
      let lostCount = 0;
      let onHoldCount = 0;
      let overdueCount = 0;

      for (const item of data || []) {
        const isClosed = item.status === 'converted' || item.status === 'lost' || item.status === 'spam';
        if (!isClosed) totalActive++;
        if (item.status === 'new') newCount++;
        else if (item.status === 'under_review') underReviewCount++;
        else if (item.status === 'quotation_prepared') quotationPreparedCount++;
        else if (item.status === 'quotation_sent') quotationSentCount++;
        else if (item.status === 'converted') convertedCount++;
        else if (item.status === 'lost') lostCount++;
        else if (item.status === 'on_hold') onHoldCount++;

        if (!isClosed && item.follow_up_at && new Date(item.follow_up_at).getTime() < now) {
          overdueCount++;
        }
      }

      return {
        total_active: totalActive,
        new_count: newCount,
        under_review_count: underReviewCount,
        quotation_prepared_count: quotationPreparedCount,
        quotation_sent_count: quotationSentCount,
        converted_count: convertedCount,
        lost_count: lostCount,
        on_hold_count: onHoldCount,
        overdue_count: overdueCount,
      };
    },
  });
}

export interface RfqPageResult {
  items: RfqListItem[];
  total: number;
  hasMore: boolean;
  searchQuery?: string;
}

export type RfqSortOption =
  | 'last_activity_desc'
  | 'follow_up_asc'
  | 'created_desc'
  | 'rfq_asc';

export function useRfqListInfinite({
  status = 'all',
  source = 'all',
  priority = 'all',
  assignedTo = 'all',
  sortBy = 'last_activity_desc',
  search = '',
  enabled = true,
}: {
  status?: string;
  source?: string;
  priority?: string;
  assignedTo?: string;
  sortBy?: RfqSortOption;
  search?: string;
  enabled?: boolean;
}) {
  const cleanSearch = sanitizeSearch(search);

  return useInfiniteQuery<RfqPageResult>({
    queryKey: ['rfq', 'list', { status, source, priority, assignedTo, sortBy, search: cleanSearch }],
    enabled,
    initialPageParam: 1,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.hasMore ? allPages.length + 1 : undefined,
    queryFn: async ({ pageParam = 1, signal }): Promise<RfqPageResult> => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const from = (page - 1) * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;

      let query = supabase
        .from('rfq_list')
        .select(
          `
          id,
          rfq_number,
          status,
          priority,
          source,
          assigned_to,
          follow_up_at,
          last_activity_at,
          created_at,
          project_city,
          project_state_code,
          version,
          contact_name,
          phone,
          email,
          company_name,
          item_count,
          types,
          headline
        `,
          { count: 'exact' }
        )
        .abortSignal(signal);

      if (status && status !== 'all') {
        if (status === 'overdue') {
          query = query.eq('is_overdue', true);
        } else if (status === 'active') {
          query = query.not('status', 'in', '("converted","lost","spam")');
        } else {
          query = query.eq('status', status);
        }
      }

      if (source && source !== 'all') {
        query = query.eq('source', source);
      }

      if (priority && priority !== 'all') {
        query = query.eq('priority', priority);
      }

      if (assignedTo && assignedTo !== 'all') {
        if (assignedTo === 'unassigned') {
          query = query.is('assigned_to', null);
        } else {
          query = query.eq('assigned_to', assignedTo);
        }
      }

      if (cleanSearch) {
        const clauses = buildSmartSearchTokenClauses(
          cleanSearch,
          ['rfq_number', 'company_name', 'contact_name', 'email', 'phone', 'project_city'],
          { prefixColumns: ['rfq_number', 'company_name', 'contact_name'] }
        );
        for (const clause of clauses) {
          query = query.or(clause);
        }
      }

      if (sortBy === 'follow_up_asc') {
        query = query.order('follow_up_at', { ascending: true, nullsFirst: false }).order('id', { ascending: false });
      } else if (sortBy === 'created_desc') {
        query = query.order('created_at', { ascending: false }).order('id', { ascending: false });
      } else if (sortBy === 'rfq_asc') {
        query = query.order('rfq_number', { ascending: true }).order('id', { ascending: true });
      } else {
        query = query.order('last_activity_at', { ascending: false }).order('id', { ascending: false });
      }

      const { data, count, error } = await query.range(from, to);

      if (error) throw new Error(error.message || 'Failed to load quote requests');

      const items = (data || []) as RfqListItem[];
      const total = count ?? items.length;
      return {
        items,
        total,
        hasMore: from + items.length < total,
        searchQuery: cleanSearch,
      };
    },
  });
}

export function useRfqDetail(id?: string, enabled: boolean = true) {
  return useQuery<RfqDetail | null>({
    queryKey: ['rfq', 'detail', id ?? null],
    enabled: enabled && Boolean(id),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      if (!id) return null;

      const [rfqRes, itemsRes, attRes, eventsRes, quotesRes] = await Promise.all([
        supabase
          .from('quote_requests')
          .select(`
            id, rfq_number, company_id, contact_id, status, assigned_to, priority, source,
            project_city, project_state_code, project_site_address, required_from, client_notes,
            follow_up_at, lost_reason, closed_at, consent_at, attribution, ip_hash, idempotency_key,
            last_activity_at, version, deleted_at, created_by, created_at, updated_at,
            company:companies(id, name, gstin, pan, city, state_code, merged_into_id, created_at, updated_at),
            contact:contacts(id, company_id, full_name, email, phone, created_at, updated_at),
            assigned_user:users!quote_requests_assigned_to_fkey(id, full_name, email)
          `)
          .eq('id', id)
          .maybeSingle(),
        supabase
          .from('quote_request_items')
          .select(`
            id, request_id, requirement_type, equipment_id, category_id, brand_id, custom_description,
            quantity, min_height_m, min_capacity_kg, duration_value, duration_unit, notes, sort_order,
            equipment:equipment_models(id, model_name, model_number, primary_image_url),
            category:equipment_categories(id, name),
            brand:equipment_brands(id, name)
          `)
          .eq('request_id', id)
          .order('sort_order', { ascending: true }),
        supabase
          .from('rfq_attachments')
          .select('id, request_id, storage_path, original_name, mime_type, size_bytes, uploaded_by, created_at')
          .eq('request_id', id)
          .order('created_at', { ascending: true }),
        supabase
          .from('rfq_events')
          .select('id, request_id, type, actor_id, data, created_at')
          .eq('request_id', id)
          .order('created_at', { ascending: false }),
        supabase
          .from('quotations')
          .select(`
            id, request_id, version, status, valid_until, place_of_supply_state,
            notes_to_client, terms_md, pdf_path, sent_at, created_by, created_at, updated_at,
            items:quotation_items(
              id, quotation_id, request_item_id, equipment_id, kind, description, hsn_sac,
              quantity, unit_price_paise, rate_unit, duration_value, discount_pct, gst_rate,
              sort_order, line_net_paise, tax_paise
            )
          `)
          .eq('request_id', id)
          .order('version', { ascending: false }),
      ]);

      if (rfqRes.error) throw new Error(rfqRes.error.message || 'Failed to load quote request');
      if (!rfqRes.data) return null;

      const rawQuotes = quotesRes.data || [];
      const quoteIds = rawQuotes.map((q: any) => q.id);
      const totalsMap = new Map<string, { subtotal: number; tax: number; total: number }>();

      if (quoteIds.length > 0) {
        const { data: totalsData } = await supabase
          .from('quotation_totals')
          .select('quotation_id, subtotal_paise, tax_paise, total_paise')
          .in('quotation_id', quoteIds);
        for (const t of totalsData || []) {
          totalsMap.set((t as any).quotation_id, {
            subtotal: Number((t as any).subtotal_paise || 0),
            tax: Number((t as any).tax_paise || 0),
            total: Number((t as any).total_paise || 0),
          });
        }
      }

      const quotations = rawQuotes.map((q: any) => {
        const totals = totalsMap.get(q.id) || { subtotal: 0, tax: 0, total: 0 };
        return {
          ...q,
          items: (q.items || []).sort((a: any, b: any) => a.sort_order - b.sort_order),
          subtotal_paise: totals.subtotal,
          tax_paise: totals.tax,
          total_paise: totals.total,
        };
      });

      return {
        ...(rfqRes.data as any),
        items: itemsRes.data || [],
        attachments: (attRes.data || []) as RfqAttachment[],
        events: (eventsRes.data || []) as RfqEvent[],
        quotations,
      } as RfqDetail;
    },
  });
}

export function useRfqSalesUsers(enabled: boolean) {
  return useQuery<Array<{ id: string; full_name: string; email: string; role: string }>>({
    queryKey: ['rfq', 'salesUsers'],
    enabled,
    staleTime: 120_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('users')
        .select('id, full_name, email, role')
        .in('role', ['super_admin', 'admin', 'sales'])
        .eq('status', 'active')
        .order('full_name', { ascending: true });
      if (error) return [];
      return (data || []) as Array<{ id: string; full_name: string; email: string; role: string }>;
    },
  });
}

export function useRfqCompanies(enabled: boolean) {
  return useQuery<CompanyWithRfqStats[]>({
    queryKey: ['rfq', 'companies'],
    enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('companies')
        .select(`
          id, name, gstin, pan, city, state_code, merged_into_id, created_at, updated_at,
          contacts(id, company_id, full_name, email, phone, created_at, updated_at),
          quote_requests(id, status, created_at)
        `)
        .order('name', { ascending: true });

      if (error) throw new Error(error.message || 'Failed to load RFQ client accounts');

      return (data || []).map((c: any) => {
        const requests = c.quote_requests || [];
        const sortedReqs = [...requests].sort(
          (a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        );
        return {
          id: c.id,
          name: c.name,
          gstin: c.gstin,
          pan: c.pan,
          city: c.city,
          state_code: c.state_code,
          merged_into_id: c.merged_into_id || null,
          created_at: c.created_at,
          updated_at: c.updated_at,
          rfq_count: requests.length,
          last_rfq_at: sortedReqs[0]?.created_at ?? null,
          primary_contact: c.contacts?.[0] ?? null,
        } as CompanyWithRfqStats;
      });
    },
  });
}

export function useRfqCatalogOptions(enabled: boolean) {
  return useQuery<{
    equipment: Array<{ id: string; model_name: string; model_number: string }>;
    categories: Array<{ id: string; name: string }>;
  }>({
    queryKey: ['rfq', 'catalogOptions'],
    enabled,
    staleTime: 180_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const [eqRes, catRes] = await Promise.all([
        supabase
          .from('equipment_models')
          .select('id, model_name, model_number')
          .is('deleted_at', null)
          .order('model_name', { ascending: true }),
        supabase
          .from('equipment_categories')
          .select('id, name')
          .order('sort_order', { ascending: true }),
      ]);
      return {
        equipment: (eqRes.data || []) as Array<{ id: string; model_name: string; model_number: string }>,
        categories: (catRes.data || []) as Array<{ id: string; name: string }>,
      };
    },
  });
}

export function useRfqBusinessProfile(enabled: boolean) {
  return useQuery<BusinessProfile | null>({
    queryKey: ['rfq', 'businessProfile'],
    enabled,
    staleTime: 120_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('business_profile')
        .select(
          'id, legal_name, gstin, address, state_code, phone, email, bank_details, default_terms_md, default_validity_days, default_gst_rate, rfq_notify_emails, logo_path, updated_at'
        )
        .eq('id', true)
        .maybeSingle();
      if (error) throw new Error(error.message || 'Failed to load business profile');
      return (data as BusinessProfile | null) ?? null;
    },
  });
}

export function useRfqMutations() {
  const queryClient = useQueryClient();

  const invalidateRfq = (id?: string) => {
    queryClient.invalidateQueries({ queryKey: ['rfq'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    if (id) queryClient.invalidateQueries({ queryKey: ['rfq', 'detail', id] });
  };

  const setStatus = useMutation({
    mutationFn: async (vars: {
      id: string;
      toStatus: RfqStatus;
      expectedVersion: number;
      lostReason?: LostReason | null;
      note?: string | null;
    }) => {
      const { data, error } = await supabase.rpc('rfq_set_status', {
        p_id: vars.id,
        p_to: vars.toStatus,
        p_expected_version: vars.expectedVersion,
        p_lost_reason: vars.lostReason || null,
        p_note: vars.note || null,
      });
      if (error) throw new Error(error.message || 'Failed to update RFQ status');
      return data;
    },
    onSuccess: (_d, vars) => invalidateRfq(vars.id),
  });

  const assignRfq = useMutation({
    mutationFn: async (vars: { id: string; userId: string | null; expectedVersion: number }) => {
      const { data, error } = await supabase.rpc('rfq_assign', {
        p_id: vars.id,
        p_user: vars.userId,
        p_expected_version: vars.expectedVersion,
      });
      if (error) throw new Error(error.message || 'Failed to assign RFQ');
      return data;
    },
    onSuccess: (_d, vars) => invalidateRfq(vars.id),
  });

  const addNote = useMutation({
    mutationFn: async (vars: { id: string; text: string }) => {
      const { data, error } = await supabase.rpc('rfq_add_note', {
        p_id: vars.id,
        p_text: vars.text.trim(),
      });
      if (error) throw new Error(error.message || 'Failed to add note');
      return data;
    },
    onSuccess: (_d, vars) => invalidateRfq(vars.id),
  });

  const logContact = useMutation({
    mutationFn: async (vars: { id: string; channel: string; summary: string }) => {
      const { data, error } = await supabase.rpc('rfq_log_contact', {
        p_id: vars.id,
        p_channel: vars.channel,
        p_summary: vars.summary.trim(),
      });
      if (error) throw new Error(error.message || 'Failed to log contact');
      return data;
    },
    onSuccess: (_d, vars) => invalidateRfq(vars.id),
  });

  const setFollowUp = useMutation({
    mutationFn: async (vars: { id: string; followUpAt: string | null }) => {
      const { data, error } = await supabase.rpc('rfq_set_follow_up', {
        p_id: vars.id,
        p_follow_up_at: vars.followUpAt,
      });
      if (error) throw new Error(error.message || 'Failed to schedule follow-up');
      return data;
    },
    onSuccess: (_d, vars) => invalidateRfq(vars.id),
  });

  const createQuotationVersion = useMutation({
    mutationFn: async (rfqId: string) => {
      const { data, error } = await supabase.rpc('rfq_create_quotation_version', {
        p_request_id: rfqId,
      });
      if (error) throw new Error(error.message || 'Failed to create quotation draft');
      return data;
    },
    onSuccess: (_d, rfqId) => invalidateRfq(rfqId),
  });

  const sendQuotation = useMutation({
    mutationFn: async (vars: { quotationId: string; rfqId: string }) => {
      const { data, error } = await supabase.rpc('rfq_send_quotation', {
        p_quotation_id: vars.quotationId,
      });
      if (error) throw new Error(error.message || 'Failed to send quotation');
      return data;
    },
    onSuccess: (_d, vars) => invalidateRfq(vars.rfqId),
  });

  const reopenRfq = useMutation({
    mutationFn: async (rfqId: string) => {
      const { data, error } = await supabase.rpc('rfq_reopen', {
        p_id: rfqId,
      });
      if (error) throw new Error(error.message || 'Failed to reopen RFQ');
      return data;
    },
    onSuccess: (_d, rfqId) => invalidateRfq(rfqId),
  });

  const submitManualRfq = useMutation({
    mutationFn: async (rawInput: z.input<typeof rfqSubmissionSchema>) => {
      const parsed = rfqSubmissionSchema.safeParse(rawInput);
      if (!parsed.success) {
        const first = parsed.error.issues[0];
        throw new Error(first?.message || 'Invalid RFQ input');
      }
      const d = parsed.data;
      const payload = {
        contact: {
          name: d.full_name,
          email: d.email,
          phone: d.phone,
          job_title: null,
        },
        company: {
          name: d.company_name || null,
          city: d.company_city || d.project_city,
          state_code: d.company_state_code || d.project_state_code,
          address: null,
        },
        request: {
          source: d.source || 'phone',
          project_city: d.project_city,
          project_state_code: d.project_state_code,
          project_site_address: d.project_site_address || null,
          required_from: d.required_from || null,
          client_notes: d.client_notes || null,
          consent_at: new Date().toISOString(),
          attribution: null,
          ip_hash: null,
          idempotency_key: d.idempotency_key || null,
        },
        items: d.items.map((item, idx) => ({
          requirement_type: item.requirement_type,
          equipment_id: item.equipment_id || null,
          category_id: item.category_id || null,
          brand_id: item.brand_id || null,
          custom_description: item.custom_description || null,
          quantity: item.quantity,
          min_height_m: item.min_height_m || null,
          min_capacity_kg: item.min_capacity_kg || null,
          duration_value: item.duration_value || null,
          duration_unit: item.duration_unit || null,
          notes: item.notes || null,
          sort_order: item.sort_order ?? idx,
        })),
        attachments: [],
      };

      const { data, error } = await supabase.rpc('submit_manual_rfq', { p: payload });
      if (!error) {
        return data as { rfq_id?: string; rfq_number?: string };
      }

      // RLS-protected fallback if submit_manual_rfq RPC is not yet present in target DB
      const errMsg = `${error.message || ''} ${error.code || ''}`;
      if (!(error.code === 'PGRST202' || errMsg.includes('Could not find the function'))) {
        throw new Error(error.message || 'Failed to create RFQ');
      }

      let companyId: string | null = null;
      if (d.company_name && d.company_name.trim()) {
        const { data: compRow, error: compErr } = await supabase
          .from('companies')
          .insert({
            name: d.company_name.trim(),
            city: d.company_city || d.project_city,
            state_code: d.company_state_code || d.project_state_code,
          })
          .select('id')
          .single();
        if (compErr) throw new Error(compErr.message);
        companyId = compRow.id;
      }

      const { data: contactRow, error: contactErr } = await supabase
        .from('contacts')
        .insert({
          company_id: companyId,
          full_name: d.full_name,
          email: d.email,
          phone: d.phone,
        })
        .select('id')
        .single();
      if (contactErr) throw new Error(contactErr.message);

      const { data: rfqNumData } = await supabase.rpc('next_rfq_number');
      const rfqNumber =
        typeof rfqNumData === 'string' && rfqNumData
          ? rfqNumData
          : `RFQ-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;

      const { data: rfqRow, error: rfqErr } = await supabase
        .from('quote_requests')
        .insert({
          rfq_number: rfqNumber,
          company_id: companyId,
          contact_id: contactRow.id,
          source: d.source || 'phone',
          status: 'new',
          project_city: d.project_city,
          project_state_code: d.project_state_code,
          project_site_address: d.project_site_address || null,
          required_from: d.required_from || null,
          client_notes: d.client_notes || null,
        })
        .select('id, rfq_number')
        .single();
      if (rfqErr) throw new Error(rfqErr.message);

      if (payload.items.length > 0) {
        await supabase.from('quote_request_items').insert(
          payload.items.map((item, idx) => ({
            request_id: rfqRow.id,
            requirement_type: item.requirement_type,
            equipment_id: item.equipment_id,
            category_id: item.category_id,
            brand_id: item.brand_id,
            custom_description: item.custom_description,
            quantity: item.quantity,
            min_height_m: item.min_height_m,
            min_capacity_kg: item.min_capacity_kg,
            duration_value: item.duration_value,
            duration_unit: item.duration_unit,
            notes: item.notes,
            sort_order: idx,
          }))
        );
      }

      return { rfq_id: rfqRow.id, rfq_number: rfqRow.rfq_number };
    },
    onSuccess: () => invalidateRfq(),
  });

  const updateBusinessProfile = useMutation({
    mutationFn: async (updates: Partial<BusinessProfile>) => {
      const { error } = await supabase
        .from('business_profile')
        .update({
          ...updates,
          updated_at: new Date().toISOString(),
        })
        .eq('id', true);
      if (error) throw new Error(error.message || 'Failed to save business settings');
      return true;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rfq', 'businessProfile'] });
    },
  });

  return {
    setStatus,
    assignRfq,
    addNote,
    logContact,
    setFollowUp,
    createQuotationVersion,
    sendQuotation,
    reopenRfq,
    submitManualRfq,
    updateBusinessProfile,
  };
}
