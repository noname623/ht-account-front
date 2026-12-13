import PeriodRequests from './PeriodRequests.jsx';
import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {UserManager} from 'oidc-client-ts';
import JSZip from 'jszip';
import {createAccess, periodSections} from './access.js';
import {downloadVacationDocument, loadEmployees, loadPeriods, loadPositions, loadSession, periods,
  rejectPeriod, request, saveOrderDetails, savePeriod, updateEmployee} from './jmix-api.js';
import './style.css';

const captions = {employees: 'Сотрудники', vacations: 'Отпуска', sickLeaves: 'Больничные',
  businessTrips: 'Командировки', absences: 'Отсутствия', notifications: 'Уведомления'};
const glyphs = {employees: '♙', vacations: '▤', sickLeaves: '+',
  businessTrips: '↗', absences: '◷', notifications: '◇'};
const statusLabels = {created: 'Создана', rejected: 'Отклонена', completed: 'Завершена'};
const periodFilters = {all: 'Все записи', ...statusLabels};
const statusOf = (row, today) => {
  if (row.rejected) return 'rejected';
  return row.endDate && row.endDate < today ? 'completed' : 'created';
};
const hasOrderDetails = row => Boolean(row.orderNumber && row.orderDate);

const date = value => value ? value.slice(0, 10).split('-').reverse().join('.') : '—';
const moment = value => value ? new Date(value).toLocaleString('ru-RU') : '—';
const name = employee => [employee?.lastName, employee?.firstName].map(part => part?.trim())
  .filter(Boolean).join(' ') || '—';
const department = employee => employee?.position?.department?.name || '—';
const documentTitles = {
  order: 'Приказ о предоставлении отпуска',
  acknowledgment: 'Лист ознакомления с приказом',
};

function businessDate() {
  const format = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit'});
  return format.format(new Date());
}


async function preview(blob) {
  const archive = await JSZip.loadAsync(blob);
  const xml = await archive.file('word/document.xml').async('string');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  return [...doc.getElementsByTagNameNS(word, 'p')].map(p =>
    [...p.getElementsByTagNameNS(word, 't')].map(t => t.textContent).join('')).filter(Boolean);
}

function Brand() {
  return <div className="brand"><span className="brand-icon" aria-hidden="true">ЛК</span><strong>Личный кабинет</strong></div>;
}

function Field({label, ...props}) {
  return <label>{label}<input {...props}/></label>;
}

function ErrorMessage({error, clear}) {
  return error && <div role="alert" className="error">{error}
    <button className="quiet" type="button" onClick={clear} aria-label="Закрыть сообщение">×</button></div>;
}

function App({oidc, localLogin, initialToken, bootError}) {
  const [token, setToken] = useState(initialToken);
  const [session, setSession] = useState(null);
  const [page, setPage] = useState('notifications');
  const [periodFilter, setPeriodFilter] = useState('all');
  const [rows, setRows] = useState([]);
  const [staff, setStaff] = useState([]);
  const [positions, setPositions] = useState([]);
  const [error, setError] = useState(bootError || '');
  const [modal, setModal] = useState(null);
  const [requestForm, setRequestForm] = useState(null);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [revision, refresh] = useState(0);
  const [filter, setFilter] = useState({query: '', department: '', position: ''});
  const today = businessDate();

  function clearSession() {
    setToken(null);
    setSession(null);
    setRows([]);
    setStaff([]);
    setPositions([]);
    setModal(null);
    setFilter({query: '', department: '', position: ''});
  }

  function report(error) {
    if (error.name === 'AbortError') return;
    if (error.status === 401) clearSession();
    setError(error.message);
  }

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    loadSession(token, controller.signal).then(({permissions, profile}) => {
      if (controller.signal.aborted) return;
      const access = createAccess(permissions, profile);
      setSession(access);
      setPage(access.sections[0]);
    }).catch(error => {
      if (controller.signal.aborted) return;
      clearSession();
      report(error);
    });
    return () => controller.abort();
  }, [token]);

  useEffect(() => {
    if (!oidc) return;
    const expired = () => {
      clearSession();
      setError('Срок действия сеанса истёк. Войдите снова.');
    };
    return oidc.events.addAccessTokenExpired(expired);
  }, [oidc]);

  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    if (session.readEmployees) {
      loadEmployees(token, session, controller.signal).then(result => {
        if (!controller.signal.aborted) setStaff(result);
      }).catch(report);
    }
    if (session.readPositions) {
      loadPositions(token, controller.signal).then(result => {
        if (!controller.signal.aborted) setPositions(result);
      }).catch(report);
    }
    return () => controller.abort();
  }, [token, session, revision]);

  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    const signal = controller.signal;
    if (page === 'employees') {
      setLoading(false);
      return;
    }
    async function read() {
      if (page === 'notifications') return request(token, '/notifications', {signal});
      const records = await loadPeriods(token, periodSections[page], signal);
      return records.sort((a, b) => b.startDate.localeCompare(a.startDate) || name(a.employee).localeCompare(name(b.employee), 'ru'));
    }
    setLoading(true);
    read().then(result => {
      if (!signal.aborted) setRows(result);
    }).catch(error => {
      if (!signal.aborted) {
        setRows([]);
        report(error);
      }
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [token, session, page, revision]);

  async function perform(task, close = true) {
    setPending(true);
    setError('');
    try {
      await task();
      if (close) {
        setModal(null);
        refresh(value => value + 1);
      }
    } catch (error) {
      report(error);
    } finally {
      setPending(false);
    }
  }

  async function signIn(event) {
    event.preventDefault();
    if (oidc) await perform(() => oidc.signinRedirect(), false);
  }

  async function logout() {
    setError('');
    try {
      if (localLogin) {
        const response = await fetch('/logout', {
          method: 'POST', headers: {Authorization: 'Bearer ' + token},
          cache: 'no-store', redirect: 'manual',
        });
        if (!response.ok && response.type !== 'opaqueredirect') throw new Error('Не удалось завершить сеанс');
        await oidc.removeUser();
        clearSession();
        await oidc.signinRedirect();
      } else {
        clearSession();
        await oidc.signoutRedirect();
      }
    } catch (cause) {
      setError(cause.message);
    }
  }

  const showError = <ErrorMessage error={error} clear={() => setError('')}/>;
  if (!session) return <div className="login">
    <form onSubmit={signIn} className="card login-card">
      <Brand/><h1>Вход в систему</h1>{showError}
      <button className="primary" disabled={!oidc || Boolean(token) || pending}>
        {token || pending ? 'Вход…' : 'Войти'}
      </button>
    </form>
  </div>;

  const canWrite = session.canWritePeriod;
  const canEditStaff = session.editEmployees;
  const activeStaff = staff.filter(employee => employee.active !== false);
  const kind = periodSections[page];
  const createKinds = kind && (session.hrCreate || canWrite(kind)) ? [kind] : [];
  const requestSection = kind === 'sickLeave' || kind === 'absence';
  const canRequest = requestSection && session.canRequest(kind);
  const createLabels = {vacation: 'Оформить отпуск', absence: 'Добавить отсутствие',
    sickLeave: 'Добавить больничный', businessTrip: 'Добавить командировку'};
  const staffVisible = staff.filter(employee => {
    const position = employee.position;
    const query = filter.query.trim().toLocaleLowerCase('ru-RU');
    return (!query || name(employee).toLocaleLowerCase('ru-RU').includes(query)) &&
      (!filter.department || position?.department?.id === filter.department) &&
      (!filter.position || position?.id === filter.position);
  });
  const visiblePositions = [...new Map([...positions, ...staff.map(employee => employee.position).filter(Boolean)]
    .map(item => [item.id, item])).values()];
  const departments = [...new Map(visiblePositions.map(item => item.department).filter(Boolean)
    .map(item => [item.id, item])).values()];

  function openForm(kind, row, options) {
    setError('');
    setModal({kind, row, options});
  }

  function save(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const {kind, row} = modal;
    if (kind === 'employee' && canEditStaff) {
      const body = {firstName: fields.firstName.trim(), lastName: fields.lastName.trim(), email: fields.email.trim() || null};
      if (fields.positionId) body.position = {id: fields.positionId};
      perform(() => updateEmployee(token, row.id, body));
    } else if (kind === 'period') {
      const periodKind = row?.kind || fields.kind;
      if (canWrite(periodKind) || (!row && session.hrCreate)) {
        perform(() => savePeriod(token, periodKind, row?.id, fields));
      }
    } else if (kind === 'orderDetails' && session.canSign) {
      perform(() => saveOrderDetails(token, row.id, fields));
    }
  }

  function openDocument(row, documentType) {
    setModal(null);
    perform(async () => {
      const {file, filename} = await downloadVacationDocument(token, row.id, documentType);
      const title = documentTitles[documentType];
      const text = await preview(file);
      setModal({kind: 'document', file, text, title, filename: filename || title + '.docx'});
    }, false);
  }

  function confirmAction(details) {
    setError('');
    setModal({kind: 'confirmation', ...details});
  }

  function closeModal() {
    setModal(null);
    setError('');
  }

  function archive(row) {
    confirmAction({
      title: 'Архивировать карточку?',
      description: name(row),
      label: 'В архив',
      destructive: true,
      run: () => updateEmployee(token, row.id, {active: false}),
    });
  }

  function reject(row) {
    if (canWrite(row.kind) && !row.rejected) {
      confirmAction({
        title: 'Отклонить запись?',
        description: periods[row.kind].label + ' · ' + name(row.employee) + ' · ' + date(row.startDate),
        label: 'Отклонить',
        destructive: true,
        run: () => rejectPeriod(token, row.kind, row.id),
      });
    }
  }

  function approveOrder(row) {
    if (session.canSign && !row.rejected && !row.hrSignedAt) {
      confirmAction({
        title: 'Согласовать приказ?',
        description: 'Приказ об отпуске сотрудника ' + name(row.employee) + ' будет согласован от имени отдела кадров.',
        label: 'Согласовать',
        run: () => request(token, '/vacations/' + row.id + '/order/hr-sign', {method: 'POST'}),
      });
    }
  }

  const action = (label, run) => <button type="button" className="quiet" disabled={pending} onClick={run}>{label}</button>;
  const badge = (value, tone = '') => <span className={'badge ' + tone}>{value}</span>;
  const period = row => <><strong>{date(row.startDate)}</strong><span className="secondary">
    {row.endDate ? 'по ' + date(row.endDate) : 'Открытый период'}</span></>;
  const visible = page === 'employees' ? staffVisible
    : kind && periodFilter !== 'all' ? rows.filter(row => statusOf(row, today) === periodFilter) : rows;
  const editAbsences = kind && kind !== 'vacation' && canWrite(kind);
  const status = row => badge(statusLabels[statusOf(row, today)], 'status-' + statusOf(row, today));

  return <div className="workspace">
    <aside><Brand/><nav aria-label="Разделы">{session.sections.map(section =>
      <button key={section} className={page === section ? 'active' : ''} aria-current={page === section ? 'page' : undefined}
        onClick={() => {setPage(section);setRequestForm(null);setError('');setModal(null);setPeriodFilter('all');if (page !== section) setRows([]);}}>
        <span aria-hidden="true">{glyphs[section]}</span>{captions[section]}</button>)}</nav>
      <div className="profile"><div className="avatar" aria-hidden="true">
        {session.fullName.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()}</div>
        <div><strong>{session.fullName}</strong>{session.roleName && <small>{session.roleName}</small>}</div></div>
      <button className="logout" onClick={logout}>Выйти</button>
    </aside>
    <main>
      <header className="page-header"><div><h1>{captions[page]}</h1>
        <p className="date">{new Intl.DateTimeFormat('ru-RU', {dateStyle: 'long', timeZone: 'Europe/Moscow'}).format(new Date())}</p></div>
        <div className="page-actions">{createKinds.length > 0 && activeStaff.length > 0 && <button className="primary"
          onClick={() => openForm('period', null, createKinds)}>{createLabels[kind]}</button>}
          {canRequest && requestForm !== kind && <button type="button" className="primary request-button"
            onClick={() => setRequestForm(kind)}><span aria-hidden="true">+</span> Подать заявку</button>}
        </div></header>
      {!modal && showError}
      {requestSection && (canRequest || session.canSign) &&
        <PeriodRequests key={kind} kind={kind} token={token} submit={canRequest} review={session.canSign}
          form={canRequest && requestForm === kind} closeForm={() => setRequestForm(null)} revision={revision} refresh={() => refresh(value => value + 1)}/>}
      {page === 'employees' && <div className="filters">
        <input aria-label="Поиск сотрудников" placeholder="ФИО сотрудника" value={filter.query}
          onChange={event => setFilter({...filter, query: event.target.value})}/>
        <select aria-label="Подразделение" value={filter.department}
          onChange={event => setFilter({...filter, department: event.target.value, position: ''})}>
          <option value="">Все подразделения</option>{departments.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        <select aria-label="Должность" value={filter.position}
          onChange={event => setFilter({...filter, position: event.target.value})}>
          <option value="">Все должности</option>{visiblePositions.filter(item => !filter.department || item.department?.id === filter.department)
            .map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
      </div>}
      {kind && <div className="period-filters" role="group" aria-label="Фильтр по периоду">
        {Object.entries(periodFilters).map(([key, label]) => <button key={key} type="button"
          className="period-filter" aria-pressed={periodFilter === key} onClick={() => setPeriodFilter(key)}>
          <span>{label}</span>
          <strong>{loading ? '—' : key === 'all' ? rows.length : rows.filter(row => statusOf(row, today) === key).length}</strong>
        </button>)}
      </div>}
      <section className="card data" aria-busy={loading}>
        {loading ? <p className="empty">Загрузка…</p> : visible.length === 0 ?
          <p className="empty">{kind && periodFilter !== 'all' ? 'В этом периоде нет записей' : 'Записей пока нет'}</p> :
          page === 'employees' ? <Table heads={['Сотрудник', 'Подразделение',
            ...(session.showEmployeeContacts ? ['Контакты'] : []), ...(canEditStaff ? ['Действия'] : [])]}>
            {visible.map(row => <tr key={row.id}><td><strong>{name(row)}</strong></td>
              <td>{department(row)}<span className="secondary">{row.position?.name}</span></td>
              {session.showEmployeeContacts && <td>{row.email || '—'}</td>}
              {canEditStaff && <td className="actions">{action('Изменить', () => openForm('employee', row))}
                {row.active !== false && action('В архив', () => archive(row))}</td>}</tr>)}</Table> :
          page === 'vacations' ? <Table heads={['Сотрудник', 'Период', 'Статус', 'Реквизиты приказа', 'Согласование отдела кадров', 'Документы и действия']}>
            {visible.map(row => <tr key={row.id}><td><strong>{name(row.employee)}</strong>
              <span className="secondary">{department(row.employee)}</span></td><td>{period(row)}</td><td>{status(row)}</td>
              <td>{hasOrderDetails(row) ? <><strong>№ {row.orderNumber}</strong>
                <span className="secondary">от {date(row.orderDate)}</span></> : <span className="secondary">Не указаны</span>}</td>
              <td>{row.hrSignedAt ? badge('Согласовано', 'green') : row.rejected ? '—' : badge('Ожидает согласования')}
                {row.hrSignedAt && <span className="secondary">{moment(row.hrSignedAt)}</span>}</td>
              <td className="actions">
                {session.canSign && action('Реквизиты приказа', () => openForm('orderDetails', row))}
                {session.canExportVacation && hasOrderDetails(row) && !row.rejected && <>
                  {action('Приказ', () => openDocument(row, 'order'))}
                  {action('Лист ознакомления', () => openDocument(row, 'acknowledgment'))}</>}
                {session.canSign && !row.rejected && !row.hrSignedAt && action('Согласовать', () => approveOrder(row))}
                {canWrite('vacation') && row.employee?.id && activeStaff.length > 0 &&
                  action('Изменить', () => openForm('period', row, ['vacation']))}
                {canWrite('vacation') && !row.rejected && action('Отклонить', () => reject(row))}
              </td></tr>)}</Table> :
          page === 'notifications' ? <ul className="inbox">{visible.map(row => <li key={row.id}>
            <div><strong>{row.title}</strong>{!row.read_at && badge('Новое', 'green')}<p>{row.body}</p><small>{moment(row.created_at)}</small></div>
            {!row.read_at && action('Прочитано', () => perform(() => request(token, '/notifications/' + row.id + '/read', {method: 'POST'})))}</li>)}</ul> :
          kind && <Table heads={['Сотрудник', 'Период', 'Статус', ...(kind === 'absence' ? ['Примечание'] : []), ...(editAbsences ? ['Действия'] : [])]}>{visible.map(row =>
            <tr key={row.kind + row.id}><td><strong>{name(row.employee)}</strong>
              <span className="secondary">{department(row.employee)}</span></td><td>{period(row)}</td>
              <td>{status(row)}</td>{kind === 'absence' && <td>{row.description || '—'}</td>}
              {editAbsences && <td className="actions">{row.employee?.id && activeStaff.length > 0 &&
                action('Изменить', () => openForm('period', row, [row.kind]))}
                {!row.rejected && action('Отклонить', () => reject(row))}</td>}</tr>)}</Table>}
      </section>
    </main>
    {modal?.kind === 'confirmation' ? <ConfirmationDialog details={modal} pending={pending}
      close={closeModal} confirm={() => perform(modal.run)} showError={showError}/>
      : modal && <Modal key={modal.kind + (modal.row?.id || '')} modal={modal} close={closeModal}
        save={save} showError={showError} pending={pending} positions={positions} staff={activeStaff} today={today}/>}
  </div>;
}

function Table({heads, children}) {
  return <div className="table-scroll"><table><thead><tr>{heads.map(head => <th key={head} scope="col">{head}</th>)}</tr></thead>
    <tbody>{children}</tbody></table></div>;
}

function ConfirmationDialog({details, pending, close, confirm, showError}) {
  const dialogRef = useRef(null);
  const cancelRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    cancelRef.current.focus();
    return () => dialog.close();
  }, []);

  function cancel(event) {
    event.preventDefault();
    if (!pending) close();
  }

  return <dialog ref={dialogRef} className="card dialog confirm-dialog" onCancel={cancel}
    aria-labelledby="confirm-title" aria-describedby="confirm-description" aria-busy={pending}>
    <h2 id="confirm-title">{details.title}</h2>
    <p id="confirm-description">{details.description}</p>
    {showError}
    <div className="confirm-actions">
      <button type="button" className="secondary-button" ref={cancelRef} onClick={close} disabled={pending}>Отмена</button>
      <button type="button" className={details.destructive ? 'primary danger' : 'primary'}
        onClick={confirm} disabled={pending}>{pending ? 'Выполняется…' : details.label}</button>
    </div>
  </dialog>;
}

function Modal({modal, close, save, showError, pending, positions, staff, today}) {
  const {kind, row, options} = modal;
  const [periodKind, setPeriodKind] = useState(row?.kind || (kind === 'period' && options[0]));
  const title = modal.title || (kind === 'orderDetails' ? 'Реквизиты приказа'
    : kind === 'employee' ? 'Карточка сотрудника' : periods[periodKind]?.label);
  useEffect(() => {
    const handle = event => {if (event.key === 'Escape' && !pending) close();};
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [close, pending]);

  function download() {
    const url = URL.createObjectURL(modal.file);
    Object.assign(document.createElement('a'), {href: url, download: modal.filename}).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <div className="shade"><section className="card dialog" role="dialog" aria-modal="true" aria-labelledby="modal-heading">
    <header><h2 id="modal-heading">{title}</h2><button className="quiet" onClick={close} disabled={pending}
      aria-label="Закрыть">×</button></header>{showError}
    {kind === 'document' ? <><div className="document">{modal.text.map((line, index) => <p key={index}>{line}</p>)}</div>
      <button className="primary" onClick={download}>Скачать DOCX</button></> :
      <form onSubmit={save}>
        {kind === 'orderDetails' && <div className="form-grid">
          <Field label="Номер приказа" name="orderNumber" defaultValue={row.orderNumber} maxLength={100} required autoFocus/>
          <Field label="Дата приказа" name="orderDate" defaultValue={row.orderDate} required type="date"/>
        </div>}
        {kind === 'employee' && <div className="form-grid">
          <Field label="Фамилия" name="lastName" defaultValue={row.lastName} required autoFocus/>
          <Field label="Имя" name="firstName" defaultValue={row.firstName} required/>
          <Field label="Электронная почта" name="email" type="email" defaultValue={row.email}/>
          {positions.length > 0 && <label>Должность<select name="positionId" defaultValue={row.position?.id || ''}>
            <option value="">Сохранить текущую должность</option>
            {positions.map(item => <option key={item.id} value={item.id}>{item.name} · {item.department?.name || '—'}</option>)}
          </select></label>}
        </div>}
        {kind === 'period' && <>
          {options.length > 1 && <label>Вид отсутствия<select name="kind" value={periodKind}
            onChange={event => setPeriodKind(event.target.value)}>{options.map(key =>
              <option key={key} value={key}>{periods[key].label}</option>)}</select></label>}
          {options.length === 1 && <input type="hidden" name="kind" value={periodKind}/>}
          <label>Сотрудник<select name="employeeId" defaultValue={row?.employee?.id || ''} required>
            <option value="">Выберите сотрудника</option>
            {row?.employee?.id && !staff.some(employee => employee.id === row.employee.id) &&
              <option value={row.employee.id}>{name(row.employee)}</option>}
            {staff.map(employee => <option key={employee.id} value={employee.id}>{name(employee)}</option>)}
          </select></label>
          <div className="form-grid dates">
            <Field label="Дата начала" name="startDate" type="date" defaultValue={row?.startDate || today} required/>
            <Field label="Дата окончания" name="endDate" type="date" defaultValue={row ? row.endDate || '' : today}
              required={periodKind !== 'sickLeave'}/>
          </div>
          {periodKind === 'absence' && <label>Примечание<textarea name="description" maxLength={1000} defaultValue={row?.description}/></label>}
        </>}
        <button className="primary" disabled={pending}>{pending ? 'Выполняется…' : 'Сохранить'}</button>
      </form>}
  </section></div>;
}

async function start() {
  let oidc, token, error, localLogin;
  const callback = location.pathname === '/auth/callback';
  try {
    const config = await fetch('/auth-config.json', {cache: 'no-store'}).then(response => response.json());
    localLogin = !config.authority || !config.client_id;
    const provider = localLogin ? {
      authority: location.origin,
      client_id: 'hr-spa',
      scope: 'hr-api',
      metadata: {
        issuer: location.origin,
        authorization_endpoint: location.origin + '/oauth2/authorize',
        token_endpoint: location.origin + '/oauth2/token',
      },
    } : config;
    oidc = new UserManager({...provider, redirect_uri: location.origin + '/auth/callback',
      post_logout_redirect_uri: location.origin + '/', response_type: 'code'});
    const user = callback ? await oidc.signinRedirectCallback() : await oidc.getUser();
    if (user && !user.expired) {
      token = user.access_token;
    } else if (!callback) {
      await oidc.signinRedirect();
      return;
    }
  } catch (cause) {
    error = cause.message;
  } finally {
    if (callback) history.replaceState(null, '', '/');
  }
  createRoot(document.getElementById('root')).render(<App oidc={oidc} localLogin={localLogin} initialToken={token} bootError={error}/>);
}

start();
