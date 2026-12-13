import React, {useEffect, useState} from 'react';
import {request} from './jmix-api.js';

const labels = {pending: 'Ожидает согласования', approved: 'Согласована', rejected: 'Отклонена'};

export default function PeriodRequests({kind, token, submit, review, form, closeForm, revision, refresh}) {
  const [rows, setRows] = useState([]);
  const [staff, setStaff] = useState([]);

  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [documents, setDocuments] = useState({});
  const path = '/period-requests/' + kind;
  useEffect(() => {
    const controller = new AbortController();
    const options = {signal: controller.signal};
    Promise.all([request(token, path, options), submit ? request(token, path + '/targets', options) : []])
      .then(([requests, targets]) => {
        if (!controller.signal.aborted) { setRows(requests); setStaff(targets); }
      }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [path, token, submit, revision]);

  async function perform(task) {
    setError(''); setBusy(true);
    try { await task(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function send(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!data.get('endDate')) data.delete('endDate');
    await perform(async () => {
      const response = await fetch('/rest' + path, {method: 'POST', headers: {Authorization: 'Bearer ' + token}, body: data});
      if (!response.ok) {
        const problem = await response.json().catch(() => ({}));
        throw new Error(response.status === 413 ? 'Файлы превышают допустимый размер' : problem.message || 'Ошибка подачи заявки: ' + response.status);
      }
      closeForm(); refresh();
    });
  }
  function decide(row, value) {
    perform(async () => {
      await request(token, '/period-requests/' + row.id + (row.manager_stage ? '/manager-decision/' : '/decision/') + value, {method: 'POST'});
      refresh();
    });
  }
  function showDocuments(id) {
    perform(async () => {
      const files = await request(token, '/period-requests/' + id + '/documents');
      setDocuments(existing => ({...existing, [id]: files}));
    });
  }
  function download(file) {
    perform(async () => {
      const response = await request(token, '/period-requests/documents/' + file.id + '/content', {file: true});
      const url = URL.createObjectURL(await response.blob());
      Object.assign(document.createElement('a'), {href: url, download: file.filename}).click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    });
  }
  if (!form && rows.length === 0 && !error) return null;

  return <section className="card period-requests">
    <h2>{form ? 'Новая заявка' : kind === 'sickLeave' ? 'Заявки на больничный' : 'Заявки на отсутствие'}</h2>
    {error && <p role="alert">{error}</p>}

    {form && <form onSubmit={send}>
      <label className="request-wide">Сотрудник<select name="employeeId" required>{staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label>Дата начала<input type="date" name="startDate" required/></label>
      <label>Дата окончания<input type="date" name="endDate" required={kind === 'absence'}/></label>
      {kind === 'absence' && <label className="request-wide">Примечание<textarea name="description" maxLength={1000}/></label>}
      <label className="request-wide request-upload">Подтверждающие документы<input type="file" name="documents" multiple required/></label>
      <div className="request-actions"><button className="primary" disabled={busy || staff.length === 0}>Отправить на согласование</button> <button type="button" disabled={busy} onClick={closeForm}>Отмена</button></div>
    </form>}
    {rows.length > 0 && <div className="request-list"><table><thead><tr>{['Сотрудник','Период','Статус','Документы и действия'].map(h => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map(r => <tr key={r.id}><td>{r.employee}</td><td>{r.start_date} — {r.end_date || 'открыт'}{r.description && <p>{r.description}</p>}</td>
        <td><span className={"request-status " + r.decision}>{r.decision === 'pending' ? (r.manager_stage ? 'У руководителя' : 'В отделе кадров') : labels[r.decision]}</span></td><td><div className="request-row-actions">{documents[r.id] ? documents[r.id].map(f => <button key={f.id} onClick={() => download(f)}>{f.filename}</button>) :
          <button onClick={() => showDocuments(r.id)}>Документы</button>}
          {(r.manager_stage ? r.my_review : review) && r.decision === 'pending' && <><button className="approve-request" disabled={busy} onClick={() => decide(r,'approved')}>Согласовать</button>
            <button className="reject-request" disabled={busy} onClick={() => decide(r,'rejected')}>Отклонить</button></>}</div></td></tr>)}</tbody></table></div>}
  </section>;
}
