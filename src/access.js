import {periods} from './jmix-api.js';

export const periodSections = {
  vacations: 'vacation',
  sickLeaves: 'sickLeave',
  businessTrips: 'businessTrip',
  absences: 'absence',
};

const roleNames = {
  'system-full-access': 'Администратор',
  'hr-admin-resource-role': 'Отдел кадров',
  'absence-resource-role': 'Специалист по учёту отсутствий',
  'manager-resource-role': 'Руководитель подразделения',
  'employee-resource-role': 'Сотрудник',
};

export function createAccess(permissions, profile) {
  const roles = new Set((permissions?.authorities || []).map(role => role.replace(/^ROLE_/, '')));
  const allowed = new Set((permissions?.entities || []).filter(item => item.value === 1).map(item => item.target));
  const can = (entity, operation) => allowed.has(entity + ':' + operation);
  const admin = roles.has('system-full-access');
  const hr = roles.has('hr-admin-resource-role');
  const absence = roles.has('absence-resource-role');
  const manager = roles.has('manager-resource-role');
  const readEmployees = (admin || hr || absence || manager) && can('hr_Employee', 'read');
  const editEmployees = (admin || hr) && can('hr_Employee', 'update');
  const periodPages = Object.keys(periodSections).filter(section => can(periods[periodSections[section]].entity, 'read'));
  const sections = [...periodPages];
  if (readEmployees) sections.push('employees');
  sections.push('notifications');

  return {
    fullName: [profile.lastName, profile.firstName].map(part => part?.trim()).filter(Boolean).join(' ') || 'Сотрудник',
    roleName: Array.from(roles, role => roleNames[role]).filter(Boolean).join(', '),
    sections,
    readEmployees,
    editEmployees,
    readPositions: editEmployees && can('hr_Position', 'read'),
    showEmployeeContacts: admin || hr,
    canRequest: kind => (manager || roles.has('employee-resource-role')) && ['sickLeave','absence'].includes(kind),
    hrCreate: admin || hr,
    canSign: admin || hr,
    canExportVacation: admin || hr || manager || roles.has('employee-resource-role'),
    canWritePeriod: kind => admin || (kind === 'vacation' ? hr : absence),
  };
}
