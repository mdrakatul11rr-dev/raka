import React, { useCallback, useEffect, useState } from 'react';
import { api, fmtDate } from '../api';
import { PageHead, Notice, Badge, Spinner, Field, useToast } from '../components';

const COUNTRIES = ['Bangladesh', 'India', 'Pakistan', 'United Arab Emirates', 'Saudi Arabia', 'Malaysia', 'Indonesia', 'Singapore', 'United Kingdom', 'United States', 'Canada', 'Australia', 'Germany', 'France', 'Spain', 'Italy', 'Netherlands', 'Turkey', 'South Africa', 'Nigeria', 'Kenya', 'Egypt', 'Brazil', 'Mexico', 'Argentina', 'Thailand', 'Vietnam', 'Philippines', 'Japan', 'South Korea', 'Other'];
const MAX_FILE = 3 * 1024 * 1024;
const ALLOWED = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('Could not read the selected file.'));
    r.readAsDataURL(file);
  });
}

const toneOf = (s) => (s === 'approved' ? 'ok' : s === 'pending' ? 'warn' : s === 'rejected' || s === 'expired' ? 'bad' : 'info');

export default function Kyc() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [form, setForm] = useState({
    legalName: '', dateOfBirth: '', country: '', address: '', city: '', postalCode: '',
    docType: 'passport', docNumber: '', docExpiry: '',
  });
  const [files, setFiles] = useState({ docFile: null, selfieFile: null, poaFile: null });
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    try { setD(await api('/account/kyc')); setErr(''); } catch (e) { setErr(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const pickFile = (k) => (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) { setFiles({ ...files, [k]: null }); return; }
    if (!ALLOWED.includes(f.type)) { toast.err('Only PNG, JPEG, WEBP or PDF files are accepted.'); e.target.value = ''; return; }
    if (f.size > MAX_FILE) { toast.err('File is larger than 3 MB. Please choose a smaller file.'); e.target.value = ''; return; }
    setFiles({ ...files, [k]: f });
  };

  const submit = async (ev) => {
    ev.preventDefault();
    if (!files.docFile || !files.selfieFile) { toast.err('Identity document and selfie are required.'); return; }
    setBusy(true);
    try {
      const docFile = await fileToDataUrl(files.docFile);
      const selfieFile = await fileToDataUrl(files.selfieFile);
      const poaFile = files.poaFile ? await fileToDataUrl(files.poaFile) : undefined;
      await api('/account/kyc', { method: 'POST', body: { ...form, docFile, selfieFile, poaFile } });
      toast.ok('Verification submitted. Our compliance team will review your documents.');
      setFiles({ docFile: null, selfieFile: null, poaFile: null });
      await load();
    } catch (e) { toast.err(e.message); } finally { setBusy(false); }
  };

  if (!d && !err) return <div className="center" style={{ padding: 60 }}><Spinner /></div>;
  if (err) return <Notice kind="bad">{err}</Notice>;

  const status = d.status || 'not_submitted';
  const k = d.kyc;
  const canSubmit = status === 'not_submitted' || status === 'rejected' || status === 'expired';

  return (
    <div>
      <PageHead title="Identity verification (KYC)" sub="Verify your identity to comply with anti-money-laundering rules and unlock withdrawals." />

      <Notice kind={status === 'approved' ? 'ok' : status === 'rejected' ? 'bad' : status === 'pending' ? 'info' : 'warn'}>
        Current status: <Badge tone={toneOf(status)}>{String(status).replace(/_/g, ' ')}</Badge>
        {status === 'not_submitted' ? ' — you have not submitted your verification yet.' : null}
        {status === 'pending' ? ' — your documents are under review by our compliance team.' : null}
        {status === 'approved' ? ' — your identity is verified. Withdrawals are unlocked.' : null}
        {status === 'rejected' ? ' — your submission was rejected. You may correct the details and resubmit below.' : null}
        {status === 'expired' ? ' — your verification has expired. Please resubmit your documents.' : null}
      </Notice>

      {k ? (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="card-title">Last submission</div>
          <div className="grid g2">
            <div>
              <div className="kv"><span>Legal full name</span><b>{k.legal_name}</b></div>
              <div className="kv"><span>Date of birth</span><b>{k.date_of_birth}</b></div>
              <div className="kv"><span>Country</span><b>{k.country}</b></div>
              <div className="kv"><span>Residential address</span><b>{k.address}{k.city ? `, ${k.city}` : ''}{k.postal_code ? ` ${k.postal_code}` : ''}</b></div>
            </div>
            <div>
              <div className="kv"><span>Document type</span><b>{String(k.doc_type || '').replace(/_/g, ' ')}</b></div>
              <div className="kv"><span>Document number</span><b>••••{k.doc_number_last4 || ''}</b></div>
              <div className="kv"><span>Document expiry</span><b>{k.doc_expiry || '—'}</b></div>
              <div className="kv"><span>Submitted</span><b>{fmtDate(k.submitted_at)}</b></div>
              <div className="kv"><span>Reviewed</span><b>{k.reviewed_at ? fmtDate(k.reviewed_at) : '—'}</b></div>
            </div>
          </div>
          {k.review_note ? <Notice kind="bad" >Review note: {k.review_note}</Notice> : null}
        </div>
      ) : null}

      {canSubmit ? (
        <form className="card" style={{ marginTop: 16 }} onSubmit={submit}>
          <div className="card-title">Submit verification</div>
          <div className="grid g2">
            <Field label="Legal full name" hint="Exactly as shown on your identity document.">
              <input value={form.legalName} onChange={set('legalName')} required maxLength={120} autoComplete="name" />
            </Field>
            <Field label="Date of birth" hint="You must be at least 18 years old.">
              <input type="date" value={form.dateOfBirth} onChange={set('dateOfBirth')} required />
            </Field>
            <Field label="Country of residence">
              <select value={form.country} onChange={set('country')} required>
                <option value="">Select country…</option>
                {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
            <Field label="City"><input value={form.city} onChange={set('city')} maxLength={80} /></Field>
          </div>
          <Field label="Residential address"><input value={form.address} onChange={set('address')} required maxLength={200} placeholder="Street, house, area" /></Field>
          <div className="grid g2">
            <Field label="Postal code"><input value={form.postalCode} onChange={set('postalCode')} maxLength={20} /></Field>
            <Field label="Document type">
              <select value={form.docType} onChange={set('docType')}>
                <option value="passport">Passport</option>
                <option value="national_id">National ID card</option>
                <option value="drivers_license">Driver's license</option>
                <option value="residence_permit">Residence permit</option>
              </select>
            </Field>
            <Field label="Document number" hint="Only the last 4 characters are retained for verification.">
              <input value={form.docNumber} onChange={set('docNumber')} maxLength={60} />
            </Field>
            <Field label="Document expiry date"><input type="date" value={form.docExpiry} onChange={set('docExpiry')} /></Field>
          </div>

          <div className="grid g3" style={{ marginTop: 8 }}>
            <Field label="Identity document image *" hint="PNG, JPEG, WEBP or PDF, max 3 MB.">
              <input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" onChange={pickFile('docFile')} required />
            </Field>
            <Field label="Selfie with your document *" hint="Clear photo of your face holding the document.">
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={pickFile('selfieFile')} required />
            </Field>
            <Field label="Proof of address (optional)" hint="Utility bill or bank statement.">
              <input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" onChange={pickFile('poaFile')} />
            </Field>
          </div>

          <Notice kind="info">Documents are stored privately and are accessible only to authorized compliance administrators. They are never shown publicly or used for marketing.</Notice>
          <button className="btn" style={{ marginTop: 12 }} disabled={busy}>{busy ? 'Uploading…' : 'Submit for verification'}</button>
        </form>
      ) : null}
    </div>
  );
}
