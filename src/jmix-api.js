export const periods = {
  vacation: {entity: 'hr_Vacation', service: 'vacationService', label: 'Отпуск'},
  absence: {entity: 'hr_Absence', service: 'absenceService', label: 'Отсутствие'},
  sickLeave: {entity: 'hr_SickLeave', service: 'sickLeaveService', label: 'Больничный'},
  businessTrip: {entity: 'hr_BusinessTrip', service: 'businessTripService', label: 'Командировка'},
};

const departmentPlan = {entity: 'hr_Department', properties: ['name']};
const positionPlan = {entity: 'hr_Position', properties: ['name', {name: 'department', fetchPlan: departmentPlan}]};
const employeePlan = {
  entity: 'hr_Employee',
  properties: ['firstName', 'lastName', 'email', 'active', {name: 'position', fetchPlan: positionPlan}],
};


export async function request(token, path, {method = 'GET', body, signal, file = false} = {}) {
  const headers = {Authorization: 'Bearer ' + token, Accept: file ? '*/*' : 'application/json'};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch('/rest' + path, {
    method, headers, signal, cache: 'no-store', redirect: 'error',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    const fallback = {401: 'Срок действия токена истёк или токен недействителен', 403: 'Доступ ограничен', 404: 'Запись не найдена'};
    const messages = Array.isArray(problem) ? problem.map(item => item.message).filter(Boolean).join('; ') : '';
    const error = new Error(messages || problem.details || problem.message || fallback[response.status] || problem.error || 'Ошибка ' + response.status);
    error.status = response.status;
    throw error;
  }
  if (file) return response;
  if (response.status === 204 || !response.headers.get('content-type')?.includes('json')) return null;
  return response.json();
}

export async function loadSession(token, signal) {
  const [permissions, profile] = await Promise.all([
    request(token, '/permissions', {signal}),
    request(token, '/userInfo', {signal}),
  ]);
  if (!profile?.username) throw new Error('Не удалось получить профиль сотрудника');
  if (!permissions.entities.some(item => item.target === 'hr_Employee:read' && item.value === 1)) {
    return {permissions, profile};
  }

  const [employee] = await listEntities(token, {
    entity: employeePlan.entity,
    properties: ['lastName', 'firstName'],
  }, signal, {conditions: [{property: 'username', operator: '=', value: profile.username}]});
  return {permissions, profile: {...employee, ...profile}};
}

async function listEntities(token, plan, signal, filter = null) {
  const rows = [];
  const limit = 200;
  const fetchPlan = JSON.stringify(plan);
  while (true) {
    const params = new URLSearchParams({fetchPlan, sort: 'id', limit, offset: rows.length});
    if (filter) params.set('filter', JSON.stringify(filter));
    const endpoint = '/entities/' + plan.entity + (filter ? '/search' : '');
    const page = await request(token, endpoint + '?' + params, {signal});
    rows.push(...page);
    if (page.length < limit) return rows;
  }
}

export function loadEmployees(token, access, signal) {
  const plan = access.showEmployeeContacts ? employeePlan : {
    ...employeePlan, properties: employeePlan.properties.filter(property => property !== 'email'),
  };
  return listEntities(token, plan, signal);
}

export function loadPositions(token, signal) {
  return listEntities(token, positionPlan, signal);
}

export function loadPeriods(token, kind, signal) {
  const extra = kind === 'vacation' ? ['type', 'hrSignedAt', 'orderNumber', 'orderDate']
    : kind === 'absence' ? ['description'] : [];
  return listEntities(token, {
    entity: periods[kind].entity,
    properties: ['startDate', 'endDate', 'rejected', ...extra, {
      name: 'employee', fetchPlan: {
        ...employeePlan, properties: employeePlan.properties.filter(property => property !== 'email' && property !== 'active'),
      },
    }],
  }, signal).then(rows => rows.map(row => ({...row, kind})));
}

export function savePeriod(token, kind, id, fields) {
  const {employeeId, startDate, endDate, description} = fields;
  const body = {employeeId, startDate, endDate: endDate || null};
  if (id) body.id = id;
  if (kind === 'vacation') body.type = 'PLANNED';
  if (kind === 'absence') body.description = description?.trim() || null;
  return request(token, '/services/' + periods[kind].service + '/' + (id ? 'update' : 'create'), {method: 'POST', body});
}

export function updateEmployee(token, id, fields) {
  return request(token, '/entities/hr_Employee/' + id, {method: 'PUT', body: fields});
}

export function saveOrderDetails(token, id, fields) {
  return request(token, '/vacations/' + id + '/order/details', {
    method: 'PUT', body: {orderNumber: fields.orderNumber.trim(), orderDate: fields.orderDate},
  });
}

export async function downloadVacationDocument(token, id, documentType) {
  const response = await request(token, '/export/vacations/' + id + '/' + documentType, {file: true});
  const encodedName = response.headers.get('Content-Disposition')?.match(/(?:^|;)\s*filename\*=UTF-8''([^;]+)/i)?.[1];
  return {file: await response.blob(), filename: encodedName ? decodeURIComponent(encodedName) : null};
}

export function rejectPeriod(token, kind, id) {
  return request(token, '/services/' + periods[kind].service + '/reject', {method: 'POST', body: {id}});
}
