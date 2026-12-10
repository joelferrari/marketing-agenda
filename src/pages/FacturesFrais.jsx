import { useState, useEffect, useRef } from 'react';
import {
  getInvoices, uploadInvoice, deleteInvoice, updateInvoice, getInvCats, addInvCat, delInvCat, envoyerInvoice,
  getBudget, addBudget, deleteBudget, updateBudget, deleteInvoiceFile, ouvrirFichierProtege,
} from '../api';
import Skeleton from '../components/Skeleton';
import { IconSettings, AVANCES_ACTIF, accesFacturesSeul } from '../nav';
import styles from './FacturesFrais.module.css';

const BASE     = import.meta.env.VITE_API_URL || '/mkt';
const budgetFileUrl = (id) => `${BASE}/budget/${id}/file`;
const invoiceFileUrl = (invoiceId, f) => f.legacy || f.id == null
  ? `${BASE}/invoices/${invoiceId}/file`
  : `${BASE}/invoices/${invoiceId}/files/${f.id}`;
const fmt      = (dt) => dt ? new Date(dt).toLocaleDateString('fr-CH', {day:'2-digit',month:'2-digit',year:'numeric'}) : '—';

const SORT_OPTS = [
  {val:'date_desc',lbl:'Date ↓'},{val:'date_asc',lbl:'Date ↑'},
  {val:'categorie',lbl:'Catégorie'},{val:'montant_desc',lbl:'Montant ↓'},
];
const STATUT_OPTS = ['Prévu','Confirmé','Payé','Annulé'];

const IcoCheck = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" style={{display:'block',flexShrink:0}}>
    <polyline points="20,6 9,17 4,12"/>
  </svg>
);

// ── Export PDF ────────────────────────────────────────────────
const exportPDF = (rows, filters, tab, cats) => {
  const title   = tab === 'budget' ? 'Budget — Projections de dépenses' : 'Factures frais';
  const periode = filters.dateDebut || filters.dateFin
    ? `Période : ${filters.dateDebut||'—'} → ${filters.dateFin||'—'}`
    : 'Toutes périodes';
  const catLabel = filters.categorie ? `Catégorie : ${filters.categorie}` : '';
  const total    = rows.reduce((s,r) => s + parseFloat(r.montant||0), 0);
  const dateCol  = tab === 'budget' ? 'Date prévue' : 'Date';

  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8">
<title>${title}</title>
<style>
  body{font-family:Georgia,serif;color:#2a2825;margin:40px}
  h1{font-size:22px;font-weight:normal;margin-bottom:4px;color:#c4737c}
  .meta{font-size:12px;color:#9b9490;margin-bottom:24px}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th{text-align:left;font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:#9b9490;
     border-bottom:2px solid #e8e0de;padding:8px 10px}
  td{padding:10px;border-bottom:1px solid #f0ebe9;vertical-align:top}
  tr:hover td{background:#fdf9f8}
  .montant{text-align:right;font-weight:600;color:#c0756e}
  .cat{font-size:11px;background:#f0ebe9;padding:2px 6px;border-radius:3px}
  .total{font-size:14px;font-weight:600;color:#c0756e;text-align:right;
         margin-top:16px;padding-top:12px;border-top:2px solid #e8e0de}
  .logo{font-size:10px;letter-spacing:.15em;text-transform:uppercase;color:#c4737c;margin-bottom:8px}
  @media print{body{margin:20px}}
</style></head><body>
<div class="logo">Rubis SPA</div>
<h1>${title}</h1>
<div class="meta">${periode}${catLabel ? ' · ' + catLabel : ''} · Exporté le ${new Date().toLocaleDateString('fr-CH')}</div>
<table>
  <thead><tr>
    <th>${dateCol}</th><th>Description</th><th>Catégorie</th>${tab==='budget'?'<th>Statut</th>':''}<th style="text-align:right">Montant CHF</th>
  </tr></thead>
  <tbody>
    ${rows.map(r=>`<tr>
      <td>${fmt(r.date_prevue||r.date_facture||r.created_at)}</td>
      <td>${r.description||'—'}</td>
      <td>${r.categorie?`<span class="cat">${r.categorie}</span>`:'—'}</td>
      ${tab==='budget'?`<td>${r.statut||'—'}</td>`:''}
      <td class="montant">${r.montant?parseFloat(r.montant).toFixed(2)+' CHF':'—'}</td>
    </tr>`).join('')}
  </tbody>
</table>
<div class="total">Total : ${total.toFixed(2)} CHF</div>
</body></html>`;

  const win = window.open('', '_blank');
  win.document.write(html);
  win.document.close();
  setTimeout(() => win.print(), 400);
};

// ── Composant principal ───────────────────────────────────────
export default function FacturesFrais({ user }) {
  const [tab,        setTab]       = useState('factures');
  const [invoices,   setInvoices]  = useState([]);
  const [budget,     setBudget]    = useState([]);
  const [cats,       setCats]      = useState([]);
  const [loading,    setLoading]   = useState(true);
  const [uploading,  setUploading] = useState(false);
  const [envoyingId, setEnvoyingId]= useState(null);
  const [toast,      setToast]     = useState(null);
  const [showUpload, setShowUpload]= useState(false);
  const [editing,    setEditing]    = useState(null); // {id, tab} en cours d'édition
  const [showCats,   setShowCats]  = useState(false);
  const [dragOver,   setDragOver]  = useState(false);
  const [files,      setFiles]     = useState([]);
  const [form,       setForm]      = useState({description:'',montant:'',categorie:'',entite:'',date_facture:'',date_prevue:'',statut:'Prévu',moyen:'facture',periodicite:''});
  const [filters,    setFilters]   = useState({dateDebut:'',dateFin:'',categorie:'',moyenPaiement:'',sort:'date_desc'});
  const [newCat,     setNewCat]    = useState('');
  const fileRef = useRef();

  const toast$    = (txt,ok=true) => { setToast({txt,ok}); setTimeout(()=>setToast(null),3500); };
  const rows      = tab === 'budget' ? budget : invoices;
  const setRows   = tab === 'budget' ? setBudget : setInvoices;
  const total     = rows.reduce((s,i) => s + parseFloat(i.montant||0), 0);
  const hasFilters = filters.dateDebut || filters.dateFin || filters.categorie || filters.moyenPaiement;

  const loadCats = async () => {
    try { const d = await getInvCats(); setCats(Array.isArray(d) ? d : []); } catch{}
  };

  const loadData = async (f=filters, t=tab) => {
    setLoading(true);
    try {
      const p = {};
      if (f.dateDebut) p.dateDebut = f.dateDebut;
      if (f.dateFin)   p.dateFin   = f.dateFin;
      if (f.categorie) p.categorie = f.categorie;
      if (f.moyenPaiement) p.moyenPaiement = f.moyenPaiement;
      if (f.sort)      p.sort      = f.sort;
      const fn = t === 'budget' ? getBudget : getInvoices;
      const d  = await fn(p);
      const setFn = t === 'budget' ? setBudget : setInvoices;
      setFn(Array.isArray(d) ? d : []);
    } catch {
      (t === 'budget' ? setBudget : setInvoices)([]);
    }
    finally { setLoading(false); }
  };

  useEffect(() => { loadCats(); loadData(); }, []);
  useEffect(() => { loadData(filters, tab); }, [tab]);

  const switchTab = (t) => { setTab(t); setFilters({dateDebut:'',dateFin:'',categorie:'',moyenPaiement:'',sort:'date_desc'}); };

  const setFilter = (key, val) => {
    const next = {...filters, [key]: val};
    setFilters(next); loadData(next, tab);
  };

  const clearFilters = () => {
    const r = {dateDebut:'',dateFin:'',categorie:'',moyenPaiement:'',sort:'date_desc'};
    setFilters(r); loadData(r, tab);
  };

  const handleFiles = (fileList) => {
    const incoming = Array.from(fileList || []);
    const valid = [];
    for (const f of incoming) {
      if (!['application/pdf','image/jpeg','image/png'].includes(f.type)) { toast$(`${f.name} : PDF, JPEG ou PNG`,false); continue; }
      if (f.size > 20*1024*1024) { toast$(`${f.name} : Max 20 MB`,false); continue; }
      valid.push(f);
    }
    if (valid.length) setFiles(fs => [...fs, ...valid]);
  };
  const removeNewFile = (idx) => setFiles(fs => fs.filter((_,i) => i !== idx));

  const ENTITES_FF = ["Mined'or", 'Rubis Spa'];
  const resetForm = () => { setFiles([]); setForm({description:'',montant:'',categorie:'',entite:'',date_facture:'',date_prevue:'',statut:'Prévu',moyen:'facture',periodicite:''}); };
  const estAbonnement = (form.categorie||'').toLowerCase().includes('abonnement');

  const upload = async () => {
    setUploading(true);
    try {
      let d;
      if (tab === 'budget') {
        // Budget — JSON sans fichier obligatoire
        d = await addBudget({
          description: form.description, montant: form.montant,
          categorie: form.categorie, date_prevue: form.date_prevue,
          statut: form.statut,
        });
      } else {
        const fd = new FormData();
        files.forEach(f => fd.append('files',f));
        fd.append('description',form.description);
        fd.append('montant',form.montant); fd.append('date_facture',form.date_facture);
        fd.append('categorie',form.categorie); fd.append('entite',form.entite||'');
        fd.append('source', ['carte_credit','avance'].includes(form.moyen) ? form.moyen : '');
        fd.append('periodicite', estAbonnement ? form.periodicite : '');
        fd.append('user_id',user?.id||'');
        d = await uploadInvoice(fd);
      }
      if (d?.erreur) throw new Error(d.erreur);
      toast$('Enregistré ✓');
      resetForm(); setShowUpload(false); loadData(filters, tab);
    } catch(e) { toast$(e.message,false); }
    finally { setUploading(false); }
  };

  const openEdit = (r) => {
    setEditing(r);
    setForm({
      description: r.description || '',
      montant:     r.montant ? String(r.montant) : '',
      categorie:   r.categorie || '',
      entite:      r.entite || '',
      date_facture: r.date_facture?.slice(0,10) || r.created_at?.slice(0,10) || '',
      date_prevue:  r.date_prevue?.slice(0,10) || '',
      statut:       r.statut || 'Prévu',
      moyen:        ['carte_credit','avance'].includes(r.source) ? r.source : 'facture',
      periodicite:  r.periodicite || '',
    });
    setShowUpload(true);
  };

  const saveEdit = async () => {
    if (!editing) return;
    setUploading(true);
    try {
      if (tab === 'budget') {
        await updateBudget(editing.id, {
          description: form.description, montant: form.montant,
          categorie: form.categorie, date_prevue: form.date_prevue, statut: form.statut,
        });
      } else {
        // FormData — les nouveaux fichiers s'ajoutent à ceux déjà attachés
        const fd = new FormData();
        fd.append('description', form.description);
        fd.append('montant',     form.montant);
        fd.append('categorie',   form.categorie);
        fd.append('entite',      form.entite||'');
        fd.append('date_facture',form.date_facture);
        if (tab === 'factures') {
          fd.append('source', ['carte_credit','avance'].includes(form.moyen) ? form.moyen : '');
          fd.append('periodicite', estAbonnement ? form.periodicite : '');
        }
        files.forEach(f => fd.append('files', f));
        await updateInvoice(editing.id, fd);
      }
      toast$('Modifié ✓');
      setShowUpload(false); setEditing(null); resetForm(); loadData(filters, tab);
    } catch(e) { toast$(e.message, false); }
    finally { setUploading(false); }
  };

  const doDelRow = async (id) => {
    if (!window.confirm('Supprimer ?')) return;
    if (tab === 'budget') await deleteBudget(id);
    else await deleteInvoice(id);
    toast$('Supprimé'); loadData(filters, tab);
  };

  // Supprime un fichier déjà attaché à la facture en cours d'édition
  const removeExistingFile = async (f) => {
    if (!editing || f.id == null) return;
    if (!window.confirm(`Supprimer ${f.original_name} ?`)) return;
    try {
      await deleteInvoiceFile(editing.id, f.id);
      setEditing(e => ({ ...e, files: e.files.filter(x => x.id !== f.id) }));
      loadData(filters, tab);
    } catch(e) { toast$(e.message || 'Erreur', false); }
  };

  // Édition instantanée d'un seul champ dans la ligne (Reçu le / Statut / Payée le)
  const updateInlineField = async (id, field, value) => {
    setRows(rs => rs.map(r => r.id === id ? { ...r, [field]: value } : r));
    try {
      const fd = new FormData();
      fd.append(field, value);
      const d = await updateInvoice(id, fd);
      if (d?.erreur) throw new Error(d.erreur);
    } catch(e) { toast$(e.message || 'Erreur', false); loadData(filters, tab); }
  };

  const doEnvoyer = async (id) => {
    setEnvoyingId(id);
    try {
      const d = await envoyerInvoice(id);
      if (d?.erreur) throw new Error(d.erreur);
      toast$('Facture envoyée ✓');
      setRows(rs => rs.map(r => r.id === id ? { ...r, envoye_le: new Date().toISOString() } : r));
    } catch(e) { toast$(e.message || 'Erreur envoi', false); }
    finally { setEnvoyingId(null); }
  };

  const doAddCat = async () => {
    if (!newCat.trim()) return;
    try { const d = await addInvCat(newCat.trim()); if(d.erreur) throw new Error(d.erreur); setNewCat(''); await loadCats(); toast$('Catégorie ajoutée'); }
    catch(e) { toast$(e.message||'Erreur',false); }
  };

  const doDelCat = async (id) => { await delInvCat(id); await loadCats(); };

  const dateField = tab === 'budget' ? (r) => r.date_prevue : (r) => r.date_facture || r.created_at;
  const STATUT_PAIEMENT_LABELS = { non_payee: 'Non payée', payee: 'Payée' };
  const showSuivi = tab === 'factures'; // Reçu le / Statut / Payée le / Envoyer
  const showMoyen = tab === 'factures'; // colonne + filtre Facture / Carte de crédit

  return (
    <>
      {toast && <div className={`${styles.toast} ${toast.ok?styles.toastOk:styles.toastErr}`}>{toast.txt}</div>}

      <main className={styles.main}>

        <div className={styles.toolbar}>
          {/* Onglets */}
          <div className={styles.tabs}>
            <button className={`${styles.tab} ${tab==='factures'?styles.tabOn:''}`} onClick={()=>switchTab('factures')}>
              Factures
            </button>
            {!accesFacturesSeul(user) && <button className={`${styles.tab} ${tab==='budget'?styles.tabOn:''}`} onClick={()=>switchTab('budget')}>
              Budget
            </button>}
          </div>
          <div className={styles.toolbarGroup}>
            <button className={styles.navSecondary} onClick={()=>setShowCats(s=>!s)} style={{display:'inline-flex',alignItems:'center',gap:'6px'}}><IconSettings/>Catégories</button>
            <button className={styles.addBtn} onClick={()=>setShowUpload(true)}>+ Ajouter</button>
            <button className={styles.navSecondary} onClick={()=>exportPDF(rows, filters, tab, cats)}>↓ PDF</button>
          </div>
        </div>

        {/* Catégories */}
        {showCats && (
          <div className={styles.catsCard}>
            <p className={styles.catsTitle}>Catégories personnalisées</p>
            <div className={styles.catsList}>
              {cats.map(c => (
                <div key={c.id} className={styles.catItem}>
                  <span>{c.nom}</span>
                  <button className={styles.catDel} onClick={()=>doDelCat(c.id)}>✕</button>
                </div>
              ))}
              {cats.length===0 && <span className={styles.catsEmpty}>Aucune catégorie</span>}
            </div>
            <div className={styles.catAdd}>
              <input value={newCat} onChange={e=>setNewCat(e.target.value)}
                onKeyDown={e=>e.key==='Enter'&&doAddCat()}
                placeholder="Nouvelle catégorie…" className={styles.catInput}/>
              <button className={styles.catAddBtn} onClick={doAddCat}>+ Ajouter</button>
            </div>
          </div>
        )}

        {/* Filtres + Total */}
        <div className={styles.filtersCard}>
          <div className={styles.filtersRow}>
            <div className={styles.mf}><label>Du</label>
              <input type="date" value={filters.dateDebut} onChange={e=>setFilter('dateDebut',e.target.value)}/>
            </div>
            <div className={styles.mf}><label>Au</label>
              <input type="date" value={filters.dateFin} onChange={e=>setFilter('dateFin',e.target.value)}/>
            </div>
            <div className={styles.mf}><label>Catégorie</label>
              <select value={filters.categorie} onChange={e=>setFilter('categorie',e.target.value)}>
                <option value="">Toutes</option>
                {cats.map(c=><option key={c.id} value={c.nom}>{c.nom}</option>)}
              </select>
            </div>
            {showMoyen && (
              <div className={styles.mf}><label>Moyen de paiement</label>
                <select value={filters.moyenPaiement} onChange={e=>setFilter('moyenPaiement',e.target.value)}>
                  <option value="">Toutes</option>
                  <option value="facture">Facture</option>
                  <option value="carte_credit">Carte de crédit</option>
                  {AVANCES_ACTIF && <option value="avance">Avance</option>}
                </select>
              </div>
            )}
            <div className={styles.mf}><label>Trier par</label>
              <select value={filters.sort} onChange={e=>setFilter('sort',e.target.value)}>
                {SORT_OPTS.map(o=><option key={o.val} value={o.val}>{o.lbl}</option>)}
              </select>
            </div>
            {hasFilters && <button className={styles.clearBtn} onClick={clearFilters}>✕ Effacer</button>}
            <div style={{flex:1}}/>
            <div className={styles.filterTotal}>
              <span>{rows.length} ligne{rows.length!==1?'s':''}</span>
              {total>0 && <strong style={{color:'var(--rouge)'}}>{total.toFixed(2)} CHF</strong>}
            </div>
          </div>
        </div>

        {/* Liste */}
        {loading ? <Skeleton rows={4}/> : (
          <div className={`${styles.list} ${showSuivi?styles.listScroll:''}`}>
            <div className={`${styles.listHeader} ${tab==='budget'?styles.listHeaderBudget:''} ${tab==='factures'?styles.listHeaderFactures:''}`}>
              <span>Date</span>
              <span>Fichier</span>
              <span>{"Entité"}</span>
              <span>{"Catégorie"}</span>
              {tab==='factures' && <span>Annuel/Mensuel</span>}
              {showMoyen && <span>Moyen</span>}
              <span>Description</span>
              {tab==='budget' && <span>Statut</span>}
              {showSuivi && <span>Statut</span>}
              {showSuivi && <span>Payée le</span>}
              <span style={{textAlign:'right'}}>Montant</span>
              <span/>
            </div>
            {!rows.length && <p className={styles.empty}>Aucune ligne trouvée</p>}
            {rows.map(r => (
              <div key={r.id} className={`${styles.row} ${tab==='budget'?styles.rowBudget:''} ${tab==='factures'?styles.rowFactures:''}`}>
                {tab==='factures'
                  ? <input type="date" className={styles.rowDateInput} value={r.date_facture?.slice(0,10)||''}
                      onChange={e=>updateInlineField(r.id,'date_facture',e.target.value)}/>
                  : <span className={styles.rowDate}>{fmt(dateField(r))}</span>
                }
                {tab==='budget'
                  ? (r.filename
                      ? <a href={budgetFileUrl(r.id)} onClick={e=>{e.preventDefault();ouvrirFichierProtege(budgetFileUrl(r.id));}} target="_blank" rel="noreferrer" className={styles.rowFile}>
                          {r.mimetype?.startsWith('image/')
                            ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                            : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                          }
                          {r.original_name}
                        </a>
                      : <span className={styles.rowDesc} style={{fontStyle:'italic',color:'var(--gris-lt)'}}>—</span>)
                  : ((r.files||[]).length
                      ? <div className={styles.rowFiles} title={r.files.map(f=>f.original_name).join(', ')}>
                          {r.files.map(f => (
                            <a key={f.id ?? f.filename} href={invoiceFileUrl(r.id,f)} onClick={e=>{e.preventDefault();ouvrirFichierProtege(invoiceFileUrl(r.id,f));}} target="_blank" rel="noreferrer" className={styles.rowFileIcon}>
                              {f.mimetype?.startsWith('image/')
                                ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                                : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                              }
                            </a>
                          ))}
                        </div>
                      : <span className={styles.rowDesc} style={{fontStyle:'italic',color:'var(--gris-lt)'}}>—</span>)
                }
                <span className={styles.rowCat}>{r.entite||'—'}</span>
                <span className={styles.rowCat}>{r.categorie||'—'}</span>
                {tab==='factures' && (
                  <span className={styles.rowCat}>{r.periodicite||'—'}</span>
                )}
                {showMoyen && (
                  <span className={styles.rowCat}>{r.source==='carte_credit' ? 'Carte de crédit' : r.source==='avance' ? 'Avance' : 'Facture'}</span>
                )}
                <span className={styles.rowDesc}>{r.description||'—'}</span>
                {tab==='budget' && <span className={styles.rowStatut} data-s={r.statut}>{r.statut||'—'}</span>}
                {showSuivi && (
                  <select className={styles.rowSelect} data-s={r.statut||'non_payee'} value={r.statut||'non_payee'}
                    onChange={e=>updateInlineField(r.id,'statut',e.target.value)}>
                    {Object.entries(STATUT_PAIEMENT_LABELS).map(([v,l])=><option key={v} value={v}>{l}</option>)}
                  </select>
                )}
                {showSuivi && (
                  <input type="date" className={styles.rowDateInput} value={r.payee_le?.slice(0,10)||''}
                    onChange={e=>updateInlineField(r.id,'payee_le',e.target.value)}/>
                )}
                <span className={styles.rowMontant} style={{color:r.montant?'var(--rouge)':'var(--gris-lt)'}}>
                  {r.montant?`${parseFloat(r.montant).toFixed(2)} CHF`:'—'}
                </span>
                <div style={{display:'flex',gap:'6px',justifyContent:'flex-end',alignItems:'center'}}>
                  {showSuivi && r.envoye_le && (
                    <span className={styles.vuBadge} title={`Envoyée le ${fmt(r.envoye_le)}`}><IcoCheck/>Vu</span>
                  )}
                  {showSuivi && (
                    <button className={styles.btnEnvoyer} disabled={envoyingId===r.id}
                      onClick={e=>{e.stopPropagation();doEnvoyer(r.id);}}>
                      {envoyingId===r.id ? '…' : 'Envoyer'}
                    </button>
                  )}
                  <button className={styles.btnView} onClick={e=>{e.stopPropagation();openEdit(r);}}>✎</button>
                  <button className={styles.rowDel} onClick={e=>{e.stopPropagation();doDelRow(r.id);}}>×</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* Modal ajout */}
      {showUpload && (
        <div className={styles.overlay} onClick={()=>{setShowUpload(false);setEditing(null);resetForm();}}>
          <div className={styles.modalBox} onClick={e=>e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <span className={styles.modalTitle}>{editing ? 'Modifier' : tab==='budget'?'Ajouter au budget':'Ajouter une facture'}</span>
              <button className={styles.modalClose} onClick={()=>{setShowUpload(false);setEditing(null);resetForm();}}>✕</button>
            </div>
            <div className={styles.modalBody}>
              {/* Fichiers déjà attachés (édition) */}
              {tab!=='budget' && editing && (editing.files||[]).length > 0 && (
                <div className={styles.mf}>
                  <label>Fichiers attachés</label>
                  <div className={styles.fileChips}>
                    {editing.files.map(f => (
                      <div key={f.id ?? f.filename} className={styles.fileChip}>
                        <a href={invoiceFileUrl(editing.id,f)} onClick={e=>{e.preventDefault();ouvrirFichierProtege(invoiceFileUrl(editing.id,f));}} target="_blank" rel="noreferrer">{f.original_name}</a>
                        {f.id != null && (
                          <button onClick={()=>removeExistingFile(f)} className={styles.clearFile}>✕</button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Drop zone — plusieurs fichiers optionnels, pour factures (création et édition) */}
              {tab!=='budget' && (
                <div className={styles.dropZone}
                  style={{borderColor:dragOver?'var(--acc)':files.length?'var(--vert)':'var(--border)',background:dragOver?'var(--acc-lt)':files.length?'var(--vert-lt)':'var(--blanc)'}}
                  onDragOver={e=>{e.preventDefault();setDragOver(true);}}
                  onDragLeave={()=>setDragOver(false)}
                  onDrop={e=>{e.preventDefault();setDragOver(false);handleFiles(e.dataTransfer.files);}}
                  onClick={()=>fileRef.current?.click()}>
                  <input ref={fileRef} type="file" multiple accept=".pdf,.jpg,.jpeg,.png" style={{display:'none'}}
                    onChange={e=>{handleFiles(e.target.files);e.target.value='';}}/>
                  {files.length ? (
                    <div className={styles.filePreview} style={{flexDirection:'column',alignItems:'stretch'}}>
                      {files.map((f,i) => (
                        <div key={i} style={{display:'flex',alignItems:'center',gap:'8px'}}>
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--vert)" strokeWidth="2" strokeLinecap="round" style={{flexShrink:0}}><polyline points="20 6 9 17 4 12"/></svg>
                          <span className={styles.fileName} style={{flex:1,textAlign:'left'}}>{f.name}</span>
                          <button onClick={e=>{e.stopPropagation();removeNewFile(i);}} className={styles.clearFile}>✕</button>
                        </div>
                      ))}
                      <span className={styles.dropSub}>Cliquez ou glissez pour ajouter d'autres fichiers</span>
                    </div>
                  ) : (
                    <div className={styles.dropHint}>
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--rose)" strokeWidth="1.3" strokeLinecap="round">
                        <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
                      </svg>
                      <span>Glissez ou <strong>cliquez pour parcourir</strong></span>
                      <span className={styles.dropSub}>PDF, JPEG, PNG — max 20 MB — plusieurs fichiers possibles, optionnel</span>
                    </div>
                  )}
                </div>
              )}
              {tab==='budget'
                ? <div className={styles.mf}><label>Date prévue</label>
                    <input type="date" value={form.date_prevue} onChange={e=>setForm(p=>({...p,date_prevue:e.target.value}))}/>
                  </div>
                : <div className={styles.mf}><label>Date de facture</label>
                    <input type="date" value={form.date_facture} onChange={e=>setForm(p=>({...p,date_facture:e.target.value}))}/>
                  </div>
              }
              {showMoyen && (
                <div className={styles.mf}><label>Moyen de paiement</label>
                  <select value={form.moyen} onChange={e=>setForm(p=>({...p,moyen:e.target.value}))}>
                    <option value="facture">Facture</option>
                    <option value="carte_credit">Carte de crédit</option>
                    {AVANCES_ACTIF && <option value="avance">Avance (compte dédié)</option>}
                  </select>
                </div>
              )}
              <div className={styles.mf}><label>{"Entité"}</label>
                <select value={form.entite} onChange={e=>setForm(p=>({...p,entite:e.target.value}))}>
                  <option value="">{"— Non spécifiée —"}</option>
                  {ENTITES_FF.map(e=><option key={e} value={e}>{e}</option>)}
                </select>
              </div>
              <div className={styles.mf}><label>{"Catégorie"}</label>
                <select value={form.categorie} onChange={e=>setForm(p=>({...p,categorie:e.target.value}))}>
                  <option value="">{"— Sans catégorie —"}</option>
                  {cats.map(c=><option key={c.id} value={c.nom}>{c.nom}</option>)}
                </select>
              </div>
              {tab==='factures' && estAbonnement && (
                <div className={styles.mf}><label>Annuel/Mensuel</label>
                  <select value={form.periodicite} onChange={e=>setForm(p=>({...p,periodicite:e.target.value}))}>
                    <option value="">{"— Non spécifié —"}</option>
                    <option value="Mensuel">Mensuel</option>
                    <option value="Annuel">Annuel</option>
                  </select>
                </div>
              )}
              <div className={styles.mf}><label>Description</label>
                <input value={form.description} onChange={e=>setForm(p=>({...p,description:e.target.value}))} placeholder="Matériel, abonnement…"/>
              </div>
              {tab==='budget' && (
                <div className={styles.mf}><label>Statut</label>
                  <select value={form.statut} onChange={e=>setForm(p=>({...p,statut:e.target.value}))}>
                    {STATUT_OPTS.map(s=><option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
              )}
              <div className={styles.mf}><label>Montant CHF</label>
                <input type="number" min="0" step="0.05" value={form.montant} onChange={e=>setForm(p=>({...p,montant:e.target.value}))} placeholder="0.00"/>
              </div>
            </div>
            <div className={styles.modalFooter}>
              <button className={styles.btnCancel} onClick={()=>{setShowUpload(false);resetForm();}}>Annuler</button>
              <button className={styles.btnSubmit} style={{background:'var(--rose)'}} onClick={editing ? saveEdit : upload} disabled={uploading}>
                {uploading?'…':'Enregistrer'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
