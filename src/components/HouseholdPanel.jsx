import { useMemo, useState } from 'react';
import { X, Users, Wallet, BarChart2, Gift, ChefHat } from 'lucide-react';
import {
  CURRENCIES,
  computeEqualSplit,
  computeWasteInsights,
  formatMoney,
  isEligibleForSurplus,
} from '../utils/freshmateHelpers';
import { formatFriendlyDate } from '../utils/dateParser';

export default function HouseholdPanel({
  open,
  onClose,
  household,
  setHousehold,
  items,
  expenses,
  setExpenses,
  wasteLog,
  surplusOffers,
  setSurplusOffers,
  currency,
  setCurrency,
  notify,
}) {
  const [section, setSection] = useState('overview');
  const [newMember, setNewMember] = useState('');
  const [expTitle, setExpTitle] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expPayer, setExpPayer] = useState('');
  const [safetySeal, setSafetySeal] = useState(false);
  const [safetyLabel, setSafetyLabel] = useState(false);
  const [selectedSurplusId, setSelectedSurplusId] = useState('');

  const wasteInsights = useMemo(() => computeWasteInsights(wasteLog), [wasteLog]);
  const totalSpending = useMemo(
    () => expenses.reduce((s, e) => s + (Number(e.total) || 0), 0),
    [expenses]
  );
  const eligible = useMemo(
    () => items.map((item) => ({ item, check: isEligibleForSurplus(item) })).filter((x) => x.check.eligible),
    [items]
  );

  if (!open) return null;

  function addMember() {
    const clean = newMember.trim();
    if (!clean || household.members.includes(clean)) return;
    setHousehold((h) => ({ ...h, mode: 'shared', members: [...h.members, clean] }));
    setNewMember('');
  }

  function addExpense(e) {
    e.preventDefault();
    const amt = Number(expAmount);
    if (!Number.isFinite(amt) || amt <= 0) return;
    const members = household.mode === 'shared' ? household.members : ['You'];
    const payer = expPayer && members.includes(expPayer) ? expPayer : members[0];
    const split = computeEqualSplit(amt, members, payer);
    setExpenses((prev) => [
      {
        id: `exp-${Date.now()}`,
        title: expTitle.trim() || 'Grocery bill',
        total: amt,
        payer,
        shares: split.shares,
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    setExpTitle('');
    setExpAmount('');
    notify(household.mode === 'shared' ? 'Split purchase recorded' : 'Expense saved', 'success');
  }

  function toggleSettle(expId, name) {
    setExpenses((prev) =>
      prev.map((exp) =>
        exp.id !== expId
          ? exp
          : {
              ...exp,
              shares: exp.shares.map((s) => (s.name === name ? { ...s, settled: !s.settled } : s)),
            }
      )
    );
  }

  function createOffer() {
    if (!safetySeal || !safetyLabel || !selectedSurplusId) {
      notify('Confirm seal, label, and select an eligible item first', 'warn');
      return;
    }
    const found = eligible.find((x) => x.item.id === selectedSurplusId)?.item;
    if (!found) return;
    setSurplusOffers((prev) => [
      {
        id: `offer-${Date.now()}`,
        name: found.name,
        expiryDate: found.expiryDate,
        note: 'Sealed · Label intact · Local community preview',
      },
      ...prev,
    ]);
    setSafetySeal(false);
    setSafetyLabel(false);
    setSelectedSurplusId('');
    notify('Surplus preview offer created', 'success');
  }

  return (
    <div className="fm-modal-backdrop" onClick={onClose}>
      <div className="fm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="fm-section-head" style={{ marginBottom: 16 }}>
          <div>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.35rem' }}>
              {section === 'overview' ? 'Household' : section === 'expenses' ? 'Split purchase' : section === 'waste' ? 'Waste insights' : section === 'surplus' ? 'Surplus exchange' : 'Cooking duty'}
            </h2>
            <p className="fm-page-sub">
              {household.name} · {household.mode === 'shared' ? 'Shared mode' : 'Personal mode'}
            </p>
          </div>
          <div style={{ display: 'inline-flex', gap: 8 }}>
            {section !== 'overview' && (
              <button className="fm-btn-secondary" onClick={() => setSection('overview')}>Back</button>
            )}
            <button className="icon-btn" onClick={onClose} aria-label="Close household menu">
              <X size={18} />
            </button>
          </div>
        </div>

        {section === 'overview' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="fm-card-soft">
              <span className="fm-eyebrow">Mode</span>
              <div className="fm-pill-row" style={{ marginTop: 8 }}>
                <button
                  className={`fm-pill ${household.mode === 'personal' ? 'active' : ''}`}
                  onClick={() => setHousehold((h) => ({ ...h, mode: 'personal' }))}
                >
                  Personal kitchen
                </button>
                <button
                  className={`fm-pill ${household.mode === 'shared' ? 'active' : ''}`}
                  onClick={() => setHousehold((h) => ({ ...h, mode: 'shared' }))}
                >
                  Shared home
                </button>
              </div>
              {household.mode === 'shared' && (
                <div style={{ marginTop: 12 }}>
                  <div style={{ fontSize: '0.86rem', fontWeight: 700 }}>
                    Members: {household.members.join(', ')}
                  </div>
                  <div className="fm-page-sub" style={{ marginBottom: 8 }}>
                    Invite code (local preview): <strong>{household.inviteCode}</strong>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="fm-input"
                      placeholder="Add member name"
                      value={newMember}
                      onChange={(e) => setNewMember(e.target.value)}
                    />
                    <button className="fm-btn-primary" onClick={addMember}>Add</button>
                  </div>
                </div>
              )}
            </div>

            <div className="fm-card" style={{ background: 'var(--bg-subtle)' }}>
              <span className="fm-eyebrow">
                {household.mode === 'shared' ? 'Shared spending' : 'Personal spending'}
              </span>
              <div style={{ fontSize: '1.7rem', fontWeight: 800, marginTop: 4 }}>
                {formatMoney(totalSpending, currency)}
              </div>
            </div>

            <div className="fm-card">
              <span className="fm-label">Display currency</span>
              <div className="fm-pill-row">
                {CURRENCIES.map((c) => (
                  <button
                    key={c.code}
                    className={`fm-pill ${currency === c.code ? 'active' : ''}`}
                    onClick={() => setCurrency(c.code)}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="fm-grid-2">
              <button className="fm-method-card" onClick={() => setSection('expenses')}>
                <Wallet size={20} color="#237a57" />
                <div>
                  <strong>Expenses</strong>
                  <div className="fm-page-sub">{expenses.length} recorded</div>
                </div>
              </button>
              <button className="fm-method-card" onClick={() => setSection('waste')}>
                <BarChart2 size={20} color="#237a57" />
                <div>
                  <strong>Waste insights</strong>
                  <div className="fm-page-sub">{wasteInsights.count} discarded</div>
                </div>
              </button>
              {household.mode === 'shared' && (
                <button className="fm-method-card" onClick={() => setSection('duty')}>
                  <ChefHat size={20} color="#237a57" />
                  <div>
                    <strong>Cooking duty</strong>
                    <div className="fm-page-sub">{household.cookDuty || 'Optional'}</div>
                  </div>
                </button>
              )}
              <button className="fm-method-card" onClick={() => setSection('surplus')}>
                <Gift size={20} color="#237a57" />
                <div>
                  <strong>Surplus exchange</strong>
                  <div className="fm-page-sub">Local preview</div>
                </div>
              </button>
            </div>
          </div>
        )}

        {section === 'expenses' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <form className="fm-card-soft" onSubmit={addExpense} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <input
                className="fm-input"
                placeholder="Bill title (e.g. Sample shopping bill)"
                value={expTitle}
                onChange={(e) => setExpTitle(e.target.value)}
              />
              <input
                className="fm-input"
                type="number"
                step="0.01"
                placeholder="Total amount"
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
              />
              {household.mode === 'shared' && (
                <div className="fm-pill-row">
                  {household.members.map((m) => (
                    <button
                      type="button"
                      key={m}
                      className={`fm-pill ${(expPayer || household.members[0]) === m ? 'active' : ''}`}
                      onClick={() => setExpPayer(m)}
                    >
                      Paid by {m}
                    </button>
                  ))}
                </div>
              )}
              <button type="submit" className="fm-btn-primary">
                {household.mode === 'shared' ? 'Confirm split' : 'Save expense'}
              </button>
              <span className="fm-page-sub">No in-app payments in v1. Track settlements here.</span>
            </form>

            {expenses.map((exp) => (
              <div key={exp.id} className="fm-card">
                <div className="fm-section-head">
                  <strong>{exp.title}</strong>
                  <strong>{formatMoney(exp.total, currency)}</strong>
                </div>
                <div className="fm-page-sub" style={{ marginBottom: 8 }}>Paid by {exp.payer}</div>
                {exp.shares.length > 1 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {exp.shares.map((s) => (
                      <div key={s.name} className="fm-section-head">
                        <span style={{ fontSize: '0.88rem' }}>
                          {s.name} · {formatMoney(s.amount, currency)}
                        </span>
                        <button
                          className={`fm-status-pill ${s.settled ? 'fm-status-fresh' : 'fm-status-soon'}`}
                          onClick={() => toggleSettle(exp.id, s.name)}
                        >
                          {s.settled ? 'Settled' : 'Owes — mark settled'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {section === 'duty' && (
          <div className="fm-card-soft">
            <Users size={18} color="#237a57" />
            <p className="fm-page-sub" style={{ marginTop: 6, marginBottom: 10 }}>
              Choose who is cooking today. Cooking duties remain completely optional.
            </p>
            <div className="fm-pill-row">
              {['Unassigned', ...household.members].map((m) => (
                <button
                  key={m}
                  className={`fm-pill ${(household.cookDuty || 'Unassigned') === m ? 'active' : ''}`}
                  onClick={() => setHousehold((h) => ({ ...h, cookDuty: m === 'Unassigned' ? '' : m }))}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        )}

        {section === 'waste' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="fm-grid-2">
              <div className="fm-card-soft">
                <span className="fm-eyebrow">Items discarded</span>
                <div style={{ fontSize: '2rem', fontWeight: 800, marginTop: 4 }}>{wasteInsights.count}</div>
              </div>
              <div className="fm-card-amber">
                <span className="fm-eyebrow" style={{ color: 'var(--soon)' }}>Recorded waste value</span>
                <div style={{ fontSize: '2rem', fontWeight: 800, marginTop: 4, color: 'var(--soon)' }}>
                  {formatMoney(wasteInsights.totalValue, currency)}
                </div>
              </div>
            </div>
            <p className="fm-page-sub">
              Estimate strictly from recorded discarded prices. Used or shared food is not counted as guaranteed money saved.
            </p>
            {wasteInsights.topReason && (
              <div className="fm-card">
                <strong>Most recorded reason</strong>
                <div className="fm-bar-track">
                  <div
                    className="fm-bar-fill"
                    style={{
                      width: `${Math.min(100, Math.round((wasteInsights.topReasonCount / Math.max(1, wasteInsights.count)) * 100))}%`,
                    }}
                  />
                </div>
                <div className="fm-page-sub" style={{ marginTop: 6 }}>
                  {wasteInsights.topReason} · {wasteInsights.topReasonCount} of {wasteInsights.count} items
                </div>
              </div>
            )}
          </div>
        )}

        {section === 'surplus' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="fm-card-soft" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <strong>Share an eligible item (Preview)</strong>
              <p className="fm-page-sub">
                Pilot allows sealed shelf-stable pantry items with intact labels and valid dates. Expired listings are blocked.
              </p>
              <select
                className="fm-input"
                value={selectedSurplusId}
                onChange={(e) => setSelectedSurplusId(e.target.value)}
              >
                <option value="">Select eligible pantry item...</option>
                {eligible.map(({ item }) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
              <label style={{ display: 'flex', gap: 8, fontSize: '0.86rem', alignItems: 'center' }}>
                <input type="checkbox" checked={safetySeal} onChange={(e) => setSafetySeal(e.target.checked)} />
                Factory seal intact and undamaged
              </label>
              <label style={{ display: 'flex', gap: 8, fontSize: '0.86rem', alignItems: 'center' }}>
                <input type="checkbox" checked={safetyLabel} onChange={(e) => setSafetyLabel(e.target.checked)} />
                Expiry date &amp; allergen label readable
              </label>
              <button className="fm-btn-primary" onClick={createOffer}>Create preview offer</button>
            </div>

            {surplusOffers.map((offer) => (
              <div key={offer.id} className="fm-card">
                <strong>{offer.name}</strong>
                <div className="fm-page-sub">
                  Best before {offer.expiryDate ? formatFriendlyDate(offer.expiryDate) : '—'} · Free
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--primary)', fontWeight: 700, marginTop: 4 }}>
                  {offer.note}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
