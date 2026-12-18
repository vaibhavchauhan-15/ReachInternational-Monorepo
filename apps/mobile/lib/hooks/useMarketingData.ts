import { useQuery, useInfiniteQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  equipmentUpsertSchema,
  equipmentPublishValidationSchema,
  equipmentEnquiryStatusSchema,
  type EquipmentEnquiryStatusInput,
} from '@reachinternational/validation';
import { buildSmartSearchTokenClauses, sanitizeSearchInput } from '@reachinternational/utils';
import { supabase } from '../supabase';

const PAGE_SIZE = 20;

export interface MarketingSummary {
  total_models: number;
  published_models: number;
  draft_models: number;
  archived_models: number;
  total_enquiries: number;
  new_enquiries: number;
}

export interface EquipmentAdminItem {
  id: string;
  slug: string;
  model_name: string;
  model_number: string;
  brand_id: string;
  brand_name: string;
  category_id: string;
  category_name: string;
  power: string;
  status: 'draft' | 'published' | 'archived';
  is_featured: boolean;
  max_platform_height_m: number | null;
  max_working_height_m: number | null;
  capacity_kg: number | null;
  weight_kg: number | null;
  primary_image_url: string | null;
  rental_available: boolean;
  purchase_available: boolean;
  version: number;
  updated_at: string;
}

export interface EquipmentDetailItem extends EquipmentAdminItem {
  subtype: string | null;
  short_description: string | null;
  full_description: string | null;
  summary: string | null;
  tagline: string | null;
  description_md: string | null;
  indoor_use: boolean;
  outdoor_use: boolean;
  primary_working_height: string | null;
  primary_capacity: string | null;
  primary_power_source: string | null;
  seo_title: string | null;
  seo_description: string | null;
}

export interface EquipmentEnquiryItem {
  id: string;
  equipment_id: string | null;
  customer_name: string;
  company_name: string | null;
  phone: string;
  email: string;
  project_location: string;
  requirement_type: string;
  rental_duration: string | null;
  additional_requirements: string | null;
  status: string;
  created_at: string;
  equipment?: { id: string; model_name: string; model_number: string } | null;
}

function sanitizeSearch(input: string): string {
  return sanitizeSearchInput(input);
}

export function useMarketingSummary(enabled: boolean) {
  return useQuery<MarketingSummary>({
    queryKey: ['marketing', 'summary'],
    enabled,
    staleTime: 20_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const [modelsRes, enquiriesRes] = await Promise.all([
        supabase
          .from('equipment_models')
          .select('id, status')
          .is('deleted_at', null),
        supabase
          .from('equipment_enquiries')
          .select('id, status'),
      ]);

      if (modelsRes.error) throw new Error(modelsRes.error.message || 'Failed to load catalog summary');
      const models = modelsRes.data || [];
      const enquiries = enquiriesRes.data || [];

      return {
        total_models: models.length,
        published_models: models.filter((m: any) => m.status === 'published').length,
        draft_models: models.filter((m: any) => m.status === 'draft').length,
        archived_models: models.filter((m: any) => m.status === 'archived').length,
        total_enquiries: enquiries.length,
        new_enquiries: enquiries.filter((e: any) => e.status === 'new').length,
      };
    },
  });
}

export function useMarketingTaxonomy(enabled: boolean) {
  return useQuery<{
    brands: Array<{ id: string; name: string; slug: string }>;
    categories: Array<{ id: string; name: string; slug: string }>;
    specDefinitions: Array<{ id: string; name: string; code: string; unit: string | null; group_name: string }>;
  }>({
    queryKey: ['marketing', 'taxonomy'],
    enabled,
    staleTime: 300_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const [brandsRes, catsRes, specsRes] = await Promise.all([
        supabase.from('equipment_brands').select('id, name, slug').order('sort_order', { ascending: true }),
        supabase.from('equipment_categories').select('id, name, slug').order('sort_order', { ascending: true }),
        supabase
          .from('equipment_spec_definitions')
          .select('id, name, code, unit, group_name')
          .order('sort_order', { ascending: true }),
      ]);
      return {
        brands: (brandsRes.data || []) as Array<{ id: string; name: string; slug: string }>,
        categories: (catsRes.data || []) as Array<{ id: string; name: string; slug: string }>,
        specDefinitions: (specsRes.data || []) as Array<{
          id: string;
          name: string;
          code: string;
          unit: string | null;
          group_name: string;
        }>,
      };
    },
  });
}

export interface EquipmentPageResult {
  items: EquipmentAdminItem[];
  total: number;
  hasMore: boolean;
  searchQuery?: string;
}

export type EquipmentSortOption =
  | 'updated_desc'
  | 'name_asc'
  | 'name_desc'
  | 'height_desc'
  | 'capacity_desc';

export function useMarketingEquipmentInfinite({
  status = 'all',
  categoryId = 'all',
  brandId = 'all',
  power = 'all',
  sortBy = 'updated_desc',
  search = '',
  enabled = true,
}: {
  status?: string;
  categoryId?: string;
  brandId?: string;
  power?: string;
  sortBy?: EquipmentSortOption;
  search?: string;
  enabled?: boolean;
}) {
  const cleanSearch = sanitizeSearch(search);

  return useInfiniteQuery<EquipmentPageResult>({
    queryKey: ['marketing', 'models', { status, categoryId, brandId, power, sortBy, search: cleanSearch }],
    enabled,
    initialPageParam: 1,
    staleTime: 20_000,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.hasMore ? allPages.length + 1 : undefined,
    queryFn: async ({ pageParam = 1, signal }): Promise<EquipmentPageResult> => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const from = (page - 1) * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;

      let query = supabase
        .from('equipment_models')
        .select(
          `
          id, slug, model_name, model_number, brand_id, category_id, power, status,
          is_featured, max_platform_height_m, max_working_height_m, capacity_kg, weight_kg,
          primary_image_url, rental_available, purchase_available, version, updated_at,
          brand:equipment_brands(id, name),
          category:equipment_categories(id, name)
        `,
          { count: 'exact' }
        )
        .is('deleted_at', null)
        .abortSignal(signal);

      if (status && status !== 'all') query = query.eq('status', status);
      if (categoryId && categoryId !== 'all') query = query.eq('category_id', categoryId);
      if (brandId && brandId !== 'all') query = query.eq('brand_id', brandId);
      if (power && power !== 'all') query = query.eq('power', power);
      if (cleanSearch) {
        const clauses = buildSmartSearchTokenClauses(cleanSearch, ['model_name', 'model_number', 'slug'], {
          prefixColumns: ['model_name', 'model_number'],
        });
        for (const clause of clauses) {
          query = query.or(clause);
        }
      }

      if (sortBy === 'name_asc') {
        query = query.order('model_name', { ascending: true }).order('id', { ascending: true });
      } else if (sortBy === 'name_desc') {
        query = query.order('model_name', { ascending: false }).order('id', { ascending: false });
      } else if (sortBy === 'height_desc') {
        query = query.order('max_working_height_m', { ascending: false, nullsFirst: false }).order('id', { ascending: false });
      } else if (sortBy === 'capacity_desc') {
        query = query.order('capacity_kg', { ascending: false, nullsFirst: false }).order('id', { ascending: false });
      } else {
        query = query.order('updated_at', { ascending: false }).order('id', { ascending: false });
      }

      const { data, count, error } = await query.range(from, to);

      if (error) throw new Error(error.message || 'Failed to load equipment models');

      const items: EquipmentAdminItem[] = (data || []).map((row: any) => ({
        ...row,
        brand_name: row.brand?.name || 'Unknown Brand',
        category_name: row.category?.name || 'Uncategorized',
      }));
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

export function useMarketingEquipmentDetail(id?: string, enabled: boolean = true) {
  return useQuery<EquipmentDetailItem | null>({
    queryKey: ['marketing', 'model', id ?? null],
    enabled: enabled && Boolean(id),
    staleTime: 20_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      if (!id) return null;
      const { data, error } = await supabase
        .from('equipment_models')
        .select(`
          id, slug, model_name, model_number, brand_id, category_id, power, status,
          subtype, short_description, full_description, summary, tagline, description_md,
          is_featured, max_platform_height_m, max_working_height_m, capacity_kg, weight_kg,
          indoor_use, outdoor_use, primary_working_height, primary_capacity, primary_power_source,
          primary_image_url, rental_available, purchase_available, seo_title, seo_description,
          version, updated_at,
          brand:equipment_brands(id, name),
          category:equipment_categories(id, name)
        `)
        .eq('id', id)
        .is('deleted_at', null)
        .maybeSingle();

      if (error) throw new Error(error.message || 'Failed to load equipment detail');
      if (!data) return null;
      const row = data as any;
      return {
        ...row,
        brand_name: row.brand?.name || 'Unknown Brand',
        category_name: row.category?.name || 'Uncategorized',
      } as EquipmentDetailItem;
    },
  });
}

export interface EnquiryPageResult {
  items: EquipmentEnquiryItem[];
  total: number;
  hasMore: boolean;
  searchQuery?: string;
}

export function useMarketingEnquiriesInfinite({
  status = 'all',
  search = '',
  enabled = true,
}: {
  status?: string;
  search?: string;
  enabled?: boolean;
}) {
  const cleanSearch = sanitizeSearch(search);

  return useInfiniteQuery<EnquiryPageResult>({
    queryKey: ['marketing', 'enquiries', { status, search: cleanSearch }],
    enabled,
    initialPageParam: 1,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.hasMore ? allPages.length + 1 : undefined,
    queryFn: async ({ pageParam = 1, signal }): Promise<EnquiryPageResult> => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const from = (page - 1) * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;

      let query = supabase
        .from('equipment_enquiries')
        .select(
          `
          id, equipment_id, customer_name, company_name, phone, email,
          project_location, requirement_type, rental_duration, additional_requirements,
          status, created_at,
          equipment:equipment_models(id, model_name, model_number)
        `,
          { count: 'exact' }
        )
        .abortSignal(signal);

      if (status && status !== 'all') {
        query = query.eq('status', status);
      }
      if (cleanSearch) {
        const clauses = buildSmartSearchTokenClauses(
          cleanSearch,
          ['customer_name', 'company_name', 'email', 'phone', 'project_location'],
          { prefixColumns: ['customer_name', 'company_name'] }
        );
        for (const clause of clauses) {
          query = query.or(clause);
        }
      }

      const { data, count, error } = await query
        .order('created_at', { ascending: false })
        .range(from, to);

      if (error) throw new Error(error.message || 'Failed to load equipment enquiries');

      const items: EquipmentEnquiryItem[] = (data || []).map((row: any) => ({
        ...row,
        equipment: Array.isArray(row.equipment) ? row.equipment[0] ?? null : row.equipment ?? null,
      }));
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

export function useMarketingMutations() {
  const queryClient = useQueryClient();
  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['marketing'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const saveModel = useMutation({
    mutationFn: async ({
      input,
      actorId,
    }: {
      input: Record<string, unknown>;
      actorId?: string;
    }) => {
      const parsed = equipmentUpsertSchema.safeParse(input);
      if (!parsed.success) {
        throw new Error(parsed.error.issues[0]?.message || 'Validation failed');
      }
      const d = parsed.data;
      if (d.status === 'published') {
        const pub = equipmentPublishValidationSchema.safeParse(d);
        if (!pub.success) {
          throw new Error(pub.error.issues[0]?.message || 'Missing publish criteria');
        }
      }

      const payload: Record<string, any> = {
        brand_id: d.brand_id,
        category_id: d.category_id,
        model_name: d.model_name,
        model_number: d.model_number,
        slug: d.slug,
        subtype: d.subtype || null,
        short_description: d.summary || d.model_name,
        full_description: d.full_description,
        tagline: d.tagline || null,
        summary: d.summary || null,
        description_md: d.description_md || d.full_description,
        power: d.power,
        status: d.status,
        is_published: d.status === 'published',
        is_featured: d.is_featured,
        rental_available: d.rental_available,
        purchase_available: d.purchase_available,
        indoor_use: d.indoor_use,
        outdoor_use: d.outdoor_use,
        max_platform_height_m: d.max_platform_height_m ?? null,
        max_working_height_m: d.max_working_height_m ?? null,
        capacity_kg: d.capacity_kg ?? null,
        weight_kg: d.weight_kg ?? null,
        primary_working_height: d.primary_working_height || null,
        primary_capacity: d.primary_capacity || null,
        primary_power_source: d.primary_power_source || null,
        seo_title: d.seo_title || null,
        seo_description: d.seo_description || null,
        updated_by: actorId ?? null,
        updated_at: new Date().toISOString(),
      };

      if (d.status === 'published') {
        payload.published_at = new Date().toISOString();
      }

      if (d.id) {
        const { data, error } = await supabase
          .from('equipment_models')
          .update({
            ...payload,
            version: (d.version || 1) + 1,
          })
          .eq('id', d.id)
          .select('id, slug, status')
          .single();
        if (error) throw new Error(error.message || 'Failed to update equipment model');
        return data;
      }

      const { data, error } = await supabase
        .from('equipment_models')
        .insert({
          ...payload,
          primary_image_url: d.primary_image_url || '/images/awp_scissor_lift.jpg',
          version: 1,
          created_by: actorId ?? null,
        })
        .select('id, slug, status')
        .single();
      if (error) throw new Error(error.message || 'Failed to create equipment model');
      return data;
    },
    onSuccess: invalidateAll,
  });

  const setModelStatus = useMutation({
    mutationFn: async ({
      id,
      status,
      actorId,
    }: {
      id: string;
      status: 'draft' | 'published' | 'archived';
      actorId?: string;
    }) => {
      const updates: Record<string, any> = {
        status,
        is_published: status === 'published',
        updated_by: actorId ?? null,
        updated_at: new Date().toISOString(),
      };
      if (status === 'published') {
        updates.published_at = new Date().toISOString();
      }
      const { error } = await supabase.from('equipment_models').update(updates).eq('id', id);
      if (error) throw new Error(error.message || 'Failed to update model status');
      return true;
    },
    onSuccess: invalidateAll,
  });

  const toggleFeatured = useMutation({
    mutationFn: async ({
      id,
      isFeatured,
      actorId,
    }: {
      id: string;
      isFeatured: boolean;
      actorId?: string;
    }) => {
      const { error } = await supabase
        .from('equipment_models')
        .update({
          is_featured: !isFeatured,
          updated_by: actorId ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id);
      if (error) throw new Error(error.message || 'Failed to update featured status');
      return true;
    },
    onSuccess: invalidateAll,
  });

  const deleteModel = useMutation({
    mutationFn: async ({ id, actorId }: { id: string; actorId?: string }) => {
      const { error } = await supabase
        .from('equipment_models')
        .update({
          deleted_at: new Date().toISOString(),
          is_published: false,
          status: 'archived',
          updated_by: actorId ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id);
      if (error) throw new Error(error.message || 'Failed to delete equipment model');
      return true;
    },
    onSuccess: invalidateAll,
  });

  const updateEnquiryStatus = useMutation({
    mutationFn: async (input: EquipmentEnquiryStatusInput) => {
      const parsed = equipmentEnquiryStatusSchema.safeParse(input);
      if (!parsed.success) throw new Error('Invalid enquiry status update');
      const { error } = await supabase
        .from('equipment_enquiries')
        .update({
          status: parsed.data.status,
          updated_at: new Date().toISOString(),
        })
        .eq('id', parsed.data.id);
      if (error) throw new Error(error.message || 'Failed to update enquiry status');
      return true;
    },
    onSuccess: invalidateAll,
  });

  return {
    saveModel,
    setModelStatus,
    toggleFeatured,
    deleteModel,
    updateEnquiryStatus,
  };
}
