import React, {useEffect, useState} from 'react';
import {request} from './jmix-api.js';

const labels = {pending: 'Ожидает согласования', approved: 'Согласована', rejected: 'Отклонена'};

export default function PeriodRequests({kind, token, submit, review, revision, refresh}) {
  const [rows, setRows] = useState([]);
  const [staff, setStaff] = useState([]);
  const [form, setForm] = useState(false);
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
      setForm(false); refresh();
    });
  }
  function decide(id, value) {
    perform(async () => {
      await request(token, '/period-requests/' + id + '/decision/' + value, {method: 'POST'});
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
  return <section className="card">
    <h2>{kind === 'sickLeave' ? 'Заявки на больничный' : 'Заявки на отсутствие'}</h2>
    {error && <p role="alert">{error}</p>}
    {submit && !form && <button className="primary" onClick={() => setForm(true)}>Подать заявку</button>}
    {form && <form onSubmit={send}>
      <label>Сотрудник<select name="employeeId" required>{staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label>Дата начала<input type="date" name="startDate" required/></label>
      <label>Дата окончания<input type="date" name="endDate" required={kind === 'absence'}/></label>
      {kind === 'absence' && <label>Примечание<textarea name="description" maxLength={1000}/></label>}
      <label>Подтверждающие документы<input type="file" name="documents" multiple required/></label>
      <button disabled={busy}>Отправить в отдел кадров</button> <button type="button" disabled={busy} onClick={() => setForm(false)}>Отмена</button>
    </form>}
    {rows.length > 0 && <table><thead><tr>{['Сотрудник','Период','Статус','Документы и действия'].map(h => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map(r => <tr key={r.id}><td>{r.employee}</td><td>{r.start_date} — {r.end_date || 'открыт'}{r.description && <p>{r.description}</p>}</td>
        <td>{labels[r.decision]}</td><td>{documents[r.id] ? documents[r.id].map(f => <button key={f.id} onClick={() => download(f)}>{f.filename}</button>) :
          <button onClick={() => showDocuments(r.id)}>Документы</button>}
          {review && r.decision === 'pending' && <><button disabled={busy} onClick={() => decide(r.id,'approved')}>Согласовать</button>
            <button disabled={busy} onClick={() => decide(r.id,'rejected')}>Отклонить</button></>}</td></tr>)}</tbody></table>}
  </section>;
}
