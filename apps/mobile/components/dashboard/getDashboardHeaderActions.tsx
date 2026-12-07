import { useRouter } from 'expo-router';

type Router = ReturnType<typeof useRouter>;
import type { HeaderActionItem } from '../ui';
import {
  RefreshCw,
  FileSpreadsheet,
  Wrench,
  CalendarCheck,
  Clock,
  Users,
  Building2,
  Settings,
  FileText,
  Plus,
  Globe,
  Mail,
} from '../ui/icon';

export interface DashboardHeaderActionsOptions {
  activeRole: string;
  refreshing: boolean;
  onRefresh: () => void;
  router: Router;
  inkColor: string;
}

export function getDashboardHeaderActions({
  activeRole,
  refreshing,
  onRefresh,
  router,
  inkColor,
}: DashboardHeaderActionsOptions): HeaderActionItem[] {
  const actions: HeaderActionItem[] = [
    {
      id: 'refresh-data',
      label: refreshing ? 'Refreshing...' : 'Refresh Dashboard',
      icon: <RefreshCw size={15} color={inkColor} />,
      onPress: onRefresh,
      disabled: refreshing,
    },
  ];

  // Role-specific operational shortcuts
  switch (activeRole) {
    case 'supervisor':
      actions.push(
        {
          id: 'op-logs',
          label: 'Review Shift Logs',
          icon: <FileSpreadsheet size={15} color={inkColor} />,
          onPress: () => router.push('/operations'),
        },
        {
          id: 'op-fleet',
          label: 'Supervised Machinery',
          icon: <Wrench size={15} color={inkColor} />,
          onPress: () => router.push('/machines'),
        },
        {
          id: 'op-attendance',
          label: 'Shift Attendance',
          icon: <CalendarCheck size={15} color={inkColor} />,
          onPress: () => router.push('/attendance'),
        }
      );
      break;

    case 'operator':
      actions.push(
        {
          id: 'op-entry',
          label: 'Record Running Hours',
          icon: <FileSpreadsheet size={15} color={inkColor} />,
          onPress: () => router.push('/operations'),
        },
        {
          id: 'op-machine',
          label: 'Assigned Equipment',
          icon: <Wrench size={15} color={inkColor} />,
          onPress: () => router.push('/machines'),
        },
        {
          id: 'op-history',
          label: 'Shift History & Logs',
          icon: <Clock size={15} color={inkColor} />,
          onPress: () => router.push('/operations'),
        },
        {
          id: 'op-attendance',
          label: 'My Attendance',
          icon: <CalendarCheck size={15} color={inkColor} />,
          onPress: () => router.push('/attendance'),
        }
      );
      break;

    case 'manager':
      actions.push(
        {
          id: 'mgr-ops',
          label: 'Operations Review',
          icon: <FileSpreadsheet size={15} color={inkColor} />,
          onPress: () => router.push('/operations'),
        },
        {
          id: 'mgr-fleet',
          label: 'Fleet Utilization',
          icon: <Wrench size={15} color={inkColor} />,
          onPress: () => router.push('/machines'),
        },
        {
          id: 'mgr-attendance',
          label: 'Attendance Roster',
          icon: <CalendarCheck size={15} color={inkColor} />,
          onPress: () => router.push('/attendance'),
        },
        {
          id: 'mgr-payroll',
          label: 'Running Hours & Payroll',
          icon: <Clock size={15} color={inkColor} />,
          onPress: () => router.push('/payroll'),
        }
      );
      break;

    case 'admin':
      actions.push(
        {
          id: 'adm-ops',
          label: 'Operations & Running Logs',
          icon: <FileSpreadsheet size={15} color={inkColor} />,
          onPress: () => router.push('/operations'),
        },
        {
          id: 'adm-fleet',
          label: 'Machinery Fleet',
          icon: <Wrench size={15} color={inkColor} />,
          onPress: () => router.push('/machines'),
        },
        {
          id: 'adm-users',
          label: 'Personnel & Directory',
          icon: <Users size={15} color={inkColor} />,
          onPress: () => router.push('/users'),
        },
        {
          id: 'adm-clients',
          label: 'Client Worksites',
          icon: <Building2 size={15} color={inkColor} />,
          onPress: () => router.push('/clients'),
        }
      );
      break;

    case 'super_admin':
      actions.push(
        {
          id: 'sa-fleet',
          label: 'Machinery Fleet Matrix',
          icon: <Wrench size={15} color={inkColor} />,
          onPress: () => router.push('/machines'),
        },
        {
          id: 'sa-users',
          label: 'User Directory & Access',
          icon: <Users size={15} color={inkColor} />,
          onPress: () => router.push('/users'),
        },
        {
          id: 'sa-clients',
          label: 'Client Directory',
          icon: <Building2 size={15} color={inkColor} />,
          onPress: () => router.push('/clients'),
        }
      );
      break;

    case 'hr':
      actions.push(
        {
          id: 'hr-staff',
          label: 'Employee Directory',
          icon: <Users size={15} color={inkColor} />,
          onPress: () => router.push('/users'),
        },
        {
          id: 'hr-attendance',
          label: 'Attendance Records',
          icon: <CalendarCheck size={15} color={inkColor} />,
          onPress: () => router.push('/attendance'),
        },
        {
          id: 'hr-payroll',
          label: 'Payroll Overview',
          icon: <Clock size={15} color={inkColor} />,
          onPress: () => router.push('/payroll'),
        }
      );
      break;

    case 'sales':
      actions.push(
        {
          id: 'sales-rfq',
          label: 'Quote Requests',
          icon: <FileText size={15} color={inkColor} />,
          onPress: () => router.push('/admin/sales/rfq' as any),
        },
        {
          id: 'sales-new-rfq',
          label: 'New Manual RFQ',
          icon: <Plus size={15} color={inkColor} />,
          onPress: () => router.push('/admin/sales/rfq/new' as any),
        },
        {
          id: 'sales-clients',
          label: 'Clients Directory',
          icon: <Building2 size={15} color={inkColor} />,
          onPress: () => router.push('/clients'),
        }
      );
      break;

    case 'marketing':
      actions.push(
        {
          id: 'mkt-equipment',
          label: 'Equipment Catalog',
          icon: <Globe size={15} color={inkColor} />,
          onPress: () => router.push('/marketing/equipment' as any),
        },
        {
          id: 'mkt-enquiries',
          label: 'Equipment Enquiries',
          icon: <Mail size={15} color={inkColor} />,
          onPress: () => router.push('/marketing/equipment/enquiries' as any),
        },
        {
          id: 'mkt-new-equipment',
          label: 'Add Equipment Model',
          icon: <Plus size={15} color={inkColor} />,
          onPress: () => router.push('/marketing/equipment/new' as any),
        }
      );
      break;
  }

  // Common system shortcuts
  actions.push(
    {
      id: 'app-settings',
      label: 'Settings & Preferences',
      icon: <Settings size={15} color={inkColor} />,
      onPress: () => router.push('/settings' as any),
    }
  );

  return actions;
}
