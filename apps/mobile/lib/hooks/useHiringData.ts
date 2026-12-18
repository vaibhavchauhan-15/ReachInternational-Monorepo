import { useQuery, useInfiniteQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import type {
  HiringSummary,
  JobDepartment,
  JobPosting,
  JobPostingListItem,
  JobApplication,
  JobStatus,
  ApplicationStatus,
} from '@reachinternational/types';
import { JobPostingInputSchema, type JobPostingInput } from '@reachinternational/validation';
import { buildSmartSearchTokenClauses, sanitizeSearchInput, slugify } from '@reachinternational/utils';
import { supabase } from '../supabase';

const PAGE_SIZE = 20;

const JOB_LIST_COLUMNS = `
  id,
  job_code,
  slug,
  title,
  department_id,
  employment_type,
  workplace_type,
  experience_level,
  min_experience_years,
  max_experience_years,
  openings,
  city,
  state_id,
  status,
  is_featured,
  apply_by,
  published_at,
  closed_at,
  created_at,
  updated_at,
  department:job_departments!job_postings_department_id_fkey(id, slug, name),
  state:states!job_postings_state_id_fkey(id, name),
  applications:job_applications(count)
`;

const JOB_DETAIL_COLUMNS = `
  id,
  job_code,
  slug,
  title,
  department_id,
  employment_type,
  workplace_type,
  experience_level,
  min_experience_years,
  max_experience_years,
  openings,
  city,
  district,
  state_id,
  country_code,
  site_note,
  salary_min,
  salary_max,
  salary_currency,
  salary_period,
  show_salary,
  summary,
  description_md,
  responsibilities,
  requirements,
  nice_to_have,
  benefits,
  skills,
  status,
  is_featured,
  apply_by,
  published_at,
  closed_at,
  close_reason,
  seo_title,
  seo_description,
  created_by,
  updated_by,
  created_at,
  updated_at,
  deleted_at,
  department:job_departments!job_postings_department_id_fkey(id, slug, name, sort_order, is_active, created_at),
  state:states!job_postings_state_id_fkey(id, name),
  applications:job_applications(count)
`;

const APPLICATION_LIST_COLUMNS = `
  id,
  application_code,
  job_id,
  full_name,
  email,
  phone,
  current_city,
  total_experience_yrs,
  current_ctc,
  expected_ctc,
  notice_period_days,
  cover_note,
  resume_path,
  resume_file_name,
  resume_mime,
  resume_size_bytes,
  source,
  consent_given_at,
  consent_version,
  status,
  rating,
  hr_notes,
  assigned_to,
  status_changed_at,
  created_at,
  updated_at,
  deleted_at,
  job:job_postings!job_applications_job_id_fkey(id, job_code, title)
`;

export const JOB_TRANSITIONS: Readonly<Record<JobStatus, readonly JobStatus[]>> = {
  draft: ['published', 'closed', 'archived'],
  published: ['draft', 'closed', 'archived'],
  closed: ['published', 'archived'],
  archived: [],
};

export const APPLICATION_TRANSITIONS: Readonly<Record<ApplicationStatus, readonly ApplicationStatus[]>> = {
  new: ['screening', 'shortlisted', 'rejected', 'withdrawn'],
  screening: ['shortlisted', 'interview', 'rejected', 'withdrawn'],
  shortlisted: ['interview', 'offered', 'rejected', 'withdrawn'],
  interview: ['shortlisted', 'offered', 'rejected', 'withdrawn'],
  offered: ['hired', 'rejected', 'withdrawn'],
  hired: [],
  rejected: [],
  withdrawn: [],
};

function sanitizeSearch(input: string): string {
  return sanitizeSearchInput(input);
}

export function useHiringSummary(enabled: boolean) {
  return useQuery<HiringSummary>({
    queryKey: ['hiring', 'summary'],
    enabled,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_hiring_summary');
      if (error) {
        throw new Error(error.message || 'Failed to load hiring metrics');
      }
      const d = (data || {}) as Partial<HiringSummary>;
      return {
        total_jobs: Number(d.total_jobs ?? 0),
        published: Number(d.published ?? 0),
        drafts: Number(d.drafts ?? 0),
        closed: Number(d.closed ?? 0),
        applications: Number(d.applications ?? 0),
        new_applications: Number(d.new_applications ?? 0),
        applications_7d: Number(d.applications_7d ?? 0),
      };
    },
  });
}

export function useHiringTaxonomy(enabled: boolean) {
  return useQuery<{
    departments: JobDepartment[];
    states: Array<{ id: number; name: string }>;
  }>({
    queryKey: ['hiring', 'taxonomy'],
    enabled,
    staleTime: 300_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const [deptRes, stateRes] = await Promise.all([
        supabase
          .from('job_departments')
          .select('id, slug, name, sort_order, is_active, created_at')
          .eq('is_active', true)
          .order('sort_order', { ascending: true }),
        supabase
          .from('states')
          .select('id, name')
          .order('name', { ascending: true }),
      ]);

      if (deptRes.error) throw new Error(deptRes.error.message);
      return {
        departments: (deptRes.data || []) as JobDepartment[],
        states: (stateRes.data || []) as Array<{ id: number; name: string }>,
      };
    },
  });
}

export interface JobPageResult {
  items: JobPostingListItem[];
  total: number;
  hasMore: boolean;
  searchQuery?: string;
}

export type JobSortOption = 'newest' | 'title_asc' | 'openings_desc' | 'closing_asc';

export function useHiringJobsInfinite({
  status = 'all',
  departmentId = 'all',
  sortBy = 'newest',
  search = '',
  enabled = true,
}: {
  status?: string;
  departmentId?: string;
  sortBy?: JobSortOption;
  search?: string;
  enabled?: boolean;
}) {
  const cleanSearch = sanitizeSearch(search);

  return useInfiniteQuery<JobPageResult>({
    queryKey: ['hiring', 'jobs', { status, departmentId, sortBy, search: cleanSearch }],
    enabled,
    initialPageParam: 1,
    staleTime: 20_000,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.hasMore ? allPages.length + 1 : undefined,
    queryFn: async ({ pageParam = 1, signal }): Promise<JobPageResult> => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const from = (page - 1) * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;

      let query = supabase
        .from('job_postings')
        .select(JOB_LIST_COLUMNS, { count: 'exact' })
        .is('deleted_at', null)
        .abortSignal(signal);

      if (status && status !== 'all') {
        query = query.eq('status', status);
      }
      if (departmentId && departmentId !== 'all') {
        const depNum = parseInt(departmentId, 10);
        if (!Number.isNaN(depNum)) {
          query = query.eq('department_id', depNum);
        }
      }
      if (cleanSearch) {
        const clauses = buildSmartSearchTokenClauses(cleanSearch, ['title', 'job_code', 'city'], {
          prefixColumns: ['title', 'job_code'],
        });
        for (const clause of clauses) {
          query = query.or(clause);
        }
      }

      if (sortBy === 'title_asc') {
        query = query.order('title', { ascending: true }).order('id', { ascending: true });
      } else if (sortBy === 'openings_desc') {
        query = query.order('openings', { ascending: false }).order('created_at', { ascending: false }).order('id', { ascending: false });
      } else if (sortBy === 'closing_asc') {
        query = query.order('apply_by', { ascending: true, nullsFirst: false }).order('id', { ascending: false });
      } else {
        query = query.order('created_at', { ascending: false }).order('id', { ascending: false });
      }

      const { data, count, error } = await query.range(from, to);

      if (error) throw new Error(error.message || 'Failed to load job postings');

      const items: JobPostingListItem[] = (data || []).map((row: any) => ({
        ...row,
        department_name: row.department?.name || 'Department',
        department_slug: row.department?.slug || '',
        state_name: row.state?.name || null,
        application_count: row.applications?.[0]?.count ?? 0,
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

export function useHiringJobDetail(id?: string, enabled: boolean = true) {
  return useQuery<JobPosting | null>({
    queryKey: ['hiring', 'job', id ?? null],
    enabled: enabled && Boolean(id),
    staleTime: 20_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      if (!id) return null;
      const { data, error } = await supabase
        .from('job_postings')
        .select(JOB_DETAIL_COLUMNS)
        .eq('id', id)
        .is('deleted_at', null)
        .abortSignal(signal)
        .maybeSingle();

      if (error) throw new Error(error.message || 'Failed to load job posting');
      if (!data) return null;
      const row = data as any;
      return {
        ...row,
        state_name: row.state?.name || null,
        application_count: row.applications?.[0]?.count ?? 0,
      } as JobPosting;
    },
  });
}

export interface ApplicationPageResult {
  items: JobApplication[];
  total: number;
  hasMore: boolean;
  searchQuery?: string;
}

export type ApplicationSortOption = 'newest' | 'oldest' | 'rating_desc';

export function useHiringApplicationsInfinite({
  status = 'all',
  jobId = 'all',
  rating = 'all',
  sortBy = 'newest',
  search = '',
  enabled = true,
}: {
  status?: string;
  jobId?: string;
  rating?: string;
  sortBy?: ApplicationSortOption;
  search?: string;
  enabled?: boolean;
}) {
  const cleanSearch = sanitizeSearch(search);

  return useInfiniteQuery<ApplicationPageResult>({
    queryKey: ['hiring', 'applications', { status, jobId, rating, sortBy, search: cleanSearch }],
    enabled,
    initialPageParam: 1,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.hasMore ? allPages.length + 1 : undefined,
    queryFn: async ({ pageParam = 1, signal }): Promise<ApplicationPageResult> => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const from = (page - 1) * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;

      let query = supabase
        .from('job_applications')
        .select(APPLICATION_LIST_COLUMNS, { count: 'exact' })
        .is('deleted_at', null)
        .abortSignal(signal);

      if (status && status !== 'all') {
        query = query.eq('status', status);
      }
      if (jobId && jobId !== 'all') {
        query = query.eq('job_id', jobId);
      }
      if (rating && rating !== 'all') {
        const ratingNum = parseInt(rating, 10);
        if (!Number.isNaN(ratingNum)) {
          query = query.gte('rating', ratingNum);
        }
      }
      if (cleanSearch) {
        const clauses = buildSmartSearchTokenClauses(
          cleanSearch,
          ['full_name', 'email', 'phone', 'application_code', 'current_city'],
          { prefixColumns: ['full_name', 'application_code'] }
        );
        for (const clause of clauses) {
          query = query.or(clause);
        }
      }

      if (sortBy === 'oldest') {
        query = query.order('created_at', { ascending: true }).order('id', { ascending: true });
      } else if (sortBy === 'rating_desc') {
        query = query.order('rating', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).order('id', { ascending: false });
      } else {
        query = query.order('created_at', { ascending: false }).order('id', { ascending: false });
      }

      const { data, count, error } = await query.range(from, to);

      if (error) throw new Error(error.message || 'Failed to load job applications');

      const items: JobApplication[] = (data || []).map((row: any) => {
        const joinedJob = Array.isArray(row.job) ? row.job[0] : row.job;
        return {
          ...row,
          ip_hash: row.ip_hash ?? null,
          job_title: joinedJob?.title ?? null,
          job_code: joinedJob?.job_code ?? null,
        } as JobApplication;
      });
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

export function useSaveJobMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      input,
      existingId,
      actorId,
    }: {
      input: JobPostingInput;
      existingId?: string;
      actorId?: string;
    }) => {
      const parsed = JobPostingInputSchema.safeParse(input);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0];
        throw new Error(firstIssue?.message || 'Validation failed');
      }

      const v = parsed.data;
      let resolvedSlug = v.slug;
      if (!existingId) {
        const { data: existingSlugs } = await supabase
          .from('job_postings')
          .select('slug')
          .ilike('slug', `${v.slug}%`);
        resolvedSlug = slugify(
          v.slug,
          (existingSlugs || []).map((j: any) => j.slug)
        );
      }

      const payload: Record<string, any> = {
        title: v.title,
        slug: resolvedSlug,
        department_id: v.department_id,
        employment_type: v.employment_type,
        workplace_type: v.workplace_type,
        experience_level: v.experience_level,
        min_experience_years: v.min_experience_years,
        max_experience_years: v.max_experience_years ?? null,
        openings: v.openings,
        city: v.city,
        district: v.district ?? null,
        state_id: v.state_id ?? null,
        country_code: v.country_code || 'IN',
        site_note: v.site_note ?? null,
        salary_min: v.salary_min ?? null,
        salary_max: v.salary_max ?? null,
        salary_currency: v.salary_currency || 'INR',
        salary_period: v.salary_period,
        show_salary: v.show_salary,
        summary: v.summary,
        description_md: v.description_md,
        responsibilities: v.responsibilities,
        requirements: v.requirements,
        nice_to_have: v.nice_to_have,
        benefits: v.benefits,
        skills: v.skills,
        status: v.status,
        is_featured: v.is_featured,
        apply_by: v.apply_by ?? null,
        seo_title: v.seo_title ?? null,
        seo_description: v.seo_description ?? null,
        updated_by: actorId ?? null,
        updated_at: new Date().toISOString(),
      };

      if (v.status === 'published') {
        payload.published_at = new Date().toISOString();
      }

      if (existingId) {
        const { data, error } = await supabase
          .from('job_postings')
          .update(payload)
          .eq('id', existingId)
          .select('id, job_code, slug, status')
          .single();
        if (error) throw new Error(error.message || 'Failed to update job posting');
        return data;
      }

      const { data, error } = await supabase
        .from('job_postings')
        .insert({
          ...payload,
          created_by: actorId ?? null,
        })
        .select('id, job_code, slug, status')
        .single();

      if (error) throw new Error(error.message || 'Failed to create job posting');
      return data;
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ['hiring'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      if (vars.existingId) {
        queryClient.invalidateQueries({ queryKey: ['hiring', 'job', vars.existingId] });
      }
    },
  });
}

export function useJobStatusMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      id,
      currentStatus,
      nextStatus,
      actorId,
    }: {
      id: string;
      currentStatus: JobStatus;
      nextStatus: JobStatus;
      actorId?: string;
    }) => {
      const allowed = JOB_TRANSITIONS[currentStatus] ?? [];
      if (!allowed.includes(nextStatus)) {
        throw new Error(`Invalid transition from ${currentStatus} to ${nextStatus}`);
      }

      const updates: Record<string, any> = {
        status: nextStatus,
        updated_by: actorId ?? null,
        updated_at: new Date().toISOString(),
      };
      if (nextStatus === 'published') {
        updates.published_at = new Date().toISOString();
        updates.closed_at = null;
      } else if (nextStatus === 'closed') {
        updates.closed_at = new Date().toISOString();
      }

      const { data, error } = await supabase
        .from('job_postings')
        .update(updates)
        .eq('id', id)
        .eq('status', currentStatus)
        .select('id, status')
        .maybeSingle();

      if (error) throw new Error(error.message || 'Failed to update job status');
      if (!data) throw new Error('Job status changed concurrently. Please refresh.');
      return data;
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ['hiring'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['hiring', 'job', vars.id] });
    },
  });
}

export function useDeleteJobMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, actorId }: { id: string; actorId?: string }) => {
      const { error } = await supabase
        .from('job_postings')
        .update({
          deleted_at: new Date().toISOString(),
          updated_by: actorId ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .is('deleted_at', null);

      if (error) throw new Error(error.message || 'Failed to delete job posting');
      return true;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['hiring'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

export function useUpdateApplicationMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      id,
      currentStatus,
      nextStatus,
      rating,
      hrNotes,
    }: {
      id: string;
      currentStatus?: ApplicationStatus;
      nextStatus?: ApplicationStatus;
      rating?: number | null;
      hrNotes?: string;
    }) => {
      const updates: Record<string, any> = {
        updated_at: new Date().toISOString(),
      };

      if (nextStatus && currentStatus && nextStatus !== currentStatus) {
        const allowed = APPLICATION_TRANSITIONS[currentStatus] ?? [];
        if (!allowed.includes(nextStatus)) {
          throw new Error(`Invalid status transition from ${currentStatus} to ${nextStatus}`);
        }
        updates.status = nextStatus;
        updates.status_changed_at = new Date().toISOString();
      }

      if (rating !== undefined) {
        updates.rating = rating;
      }
      if (hrNotes !== undefined) {
        updates.hr_notes = hrNotes.trim();
      }

      const { data, error } = await supabase
        .from('job_applications')
        .update(updates)
        .eq('id', id)
        .is('deleted_at', null)
        .select('id, status, rating, hr_notes')
        .maybeSingle();

      if (error) throw new Error(error.message || 'Failed to update application');
      if (!data) throw new Error('Application not found or updated concurrently.');
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['hiring'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

export async function getApplicationResumeSignedUrl(resumePath: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from('career_resumes')
    .createSignedUrl(resumePath, 120);
  if (error || !data?.signedUrl) {
    throw new Error(error?.message || 'Unable to generate resume link');
  }
  return data.signedUrl;
}
