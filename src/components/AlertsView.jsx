import { useMemo, useState } from 'react';
import { Bell, CheckCircle2, Snowflake, Trash2, ChefHat, Clock, Send } from 'lucide-react';
import { formatShortDate, getFreshnessTier } from '../utils/dateParser';

export default function AlertsView({
  items,
  onConsumeItem,
  onMoveToFreezer,
  onTossItem,
  onGoToRecipes,
  notify,
}) {
  const [digestTime, setDigestTime] = useState('08:00');
  const [leadDays, setLeadDays] = useState(2);

  const alertItems = useMemo(() => {
    return items
      .map((item) => ({ ...item, tier: getFreshnessTier(item.expiryDate) }))
      .filter((item) => item.tier.days <= leadDays)
      .sort((a, b) => a.tier.days - b.tier.days);
  }, [items, leadDays]);

  const handleTestBrowserNotif = async () => {
    const names = alertItems.slice(0, 3).map((i) => i.name.replace(/\s*\(.+\)/, '')).join(', ');
    const body = alertItems.length
      ? `${names}${alertItems.length > 3 ? ` +${alertItems.length - 3} more` : ''} expire within ${leadDays} days. Open recipes to rescue them.`
      : 'Everything in your kitchen looks fresh today!';

    if (typeof window !== 'undefined' && 'Notification' in window) {
      try {
        const perm =
          Notification.permission === 'granted'
            ? 'granted'
            : await Notification.requestPermission();
        if (perm === 'granted') {
          new Notification('FreshBeep Morning Digest', { body });
          notify('Sent native browser notification!', 'success');
          return;
        }
      } catch {
        // Fallback to in-app toast
      }
    }
    notify(`Morning Digest Preview: ${body}`, 'success');
  };

  return (
    <div>
      <header className="page-header">
        <div>
          <h1 className="page-title">Smart Alerts &amp; Digest</h1>
          <p className="page-subtitle">
            One calm morning summary instead of spamming 10 separate reminders. Act directly on expiring items right here.
          </p>
        </div>
        <div className="header-actions">
          <button className="btn btn-primary" onClick={handleTestBrowserNotif}>
            <Send size={15} />
            Test Morning Notification
          </button>
        </div>
      </header>

      <div className="alerts-grid">
        {/* Actionable Alert Queue */}
        <section className="card">
          <div style={{ padding: '18px 20px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.22rem', fontWeight: 600 }}>
                Expiring Within {leadDays} Day{leadDays > 1 ? 's' : ''}
              </h2>
              <p style={{ fontSize: '0.8rem', color: 'var(--ink-secondary)' }}>
                {alertItems.length === 0
                  ? 'Zero urgent items right now — nice work!'
                  : `${alertItems.length} item${alertItems.length > 1 ? 's' : ''} need a quick call`}
              </p>
            </div>
            <button className="btn btn-soft btn-sm" onClick={onGoToRecipes}>
              <ChefHat size={14} />
              Cook Ideas
            </button>
          </div>

          {alertItems.length === 0 ? (
            <div className="empty-state">
              <div style={{ fontSize: '2.1rem', marginBottom: 8 }}>🌿</div>
              <h3 style={{ fontWeight: 700, color: 'var(--ink)' }}>All clear!</h3>
              <p style={{ fontSize: '0.86rem', marginTop: 4 }}>
                Nothing expires in the next {leadDays} days. Increase the lead window to preview upcoming items.
              </p>
            </div>
          ) : (
            alertItems.map((item) => (
              <div key={item.id} className="alert-row">
                <div className="alert-item-main">
                  <div className="inv-avatar" style={{ width: 42, height: 42, fontSize: '1.3rem' }}>
                    {item.emoji}
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.94rem' }}>{item.name}</div>
                    <div style={{ fontSize: '0.77rem', color: 'var(--ink-muted)', display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span>{item.zone}</span>
                      <span>•</span>
                      <span>Exp {formatShortDate(item.expiryDate)}</span>
                      <span className={`status-pill ${item.tier.key}`} style={{ padding: '1px 7px', fontSize: '0.69rem' }}>
                        {item.tier.label}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="alert-actions">
                  <button className="btn btn-soft btn-sm" onClick={() => onConsumeItem(item.id)}>
                    <CheckCircle2 size={14} />
                    Consumed
                  </button>
                  {item.zone !== 'Freezer' && (
                    <button className="btn btn-secondary btn-sm" onClick={() => onMoveToFreezer(item.id)}>
                      <Snowflake size={14} />
                      Freeze +30d
                    </button>
                  )}
                  <button className="btn btn-danger-soft btn-sm" onClick={() => onTossItem(item.id)}>
                    <Trash2 size={14} />
                    Throw Away
                  </button>
                </div>
              </div>
            ))
          )}
        </section>

        {/* Right Side: Digest Preview & Controls */}
        <aside style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="digest-phone-preview">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.78rem', color: '#b4c2bb' }}>
              <span style={{ fontWeight: 600 }}>Lock-Screen Digest Preview</span>
              <span className="mono">{digestTime}</span>
            </div>
            <div className="notif-bubble">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                <div style={{ width: 22, height: 22, borderRadius: 6, background: '#145341', display: 'grid', placeItems: 'center' }}>
                  <Bell size={12} color="#fff" />
                </div>
                <strong style={{ fontSize: '0.84rem' }}>FreshBeep • Daily Kitchen Brief</strong>
              </div>
              <p style={{ fontSize: '0.82rem', color: '#d9e3de', lineHeight: 1.45 }}>
                {alertItems.length > 0 ? (
                  <>
                    Heads up:{' '}
                    <strong style={{ color: '#fff' }}>
                      {alertItems
                        .slice(0, 2)
                        .map((i) => i.name.replace(/\s*\(.+\)/, ''))
                        .join(' & ')}
                    </strong>{' '}
                    {alertItems.length > 2 ? `and ${alertItems.length - 2} more ` : ''}
                    expire within {leadDays} day{leadDays > 1 ? 's' : ''}. Tap for quick recipes or freeze to extend.
                  </>
                ) : (
                  'Good morning! Everything in your fridge and pantry is fresh right now.'
                )}
              </p>
              <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
                <span style={{ fontSize: '0.72rem', padding: '4px 9px', borderRadius: 8, background: 'rgba(255,255,255,0.14)' }}>
                  See Recipes
                </span>
                <span style={{ fontSize: '0.72rem', padding: '4px 9px', borderRadius: 8, background: 'rgba(255,255,255,0.14)' }}>
                  Mark Used
                </span>
              </div>
            </div>
          </div>

          <div className="card card-pad">
            <h3 style={{ fontSize: '0.98rem', fontWeight: 700, marginBottom: 14 }}>Reminder Preferences</h3>
            <label className="field" style={{ marginBottom: 14 }}>
              <span className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <Clock size={13} /> Daily digest time
              </span>
              <input
                type="time"
                className="input mono"
                value={digestTime}
                onChange={(e) => setDigestTime(e.target.value)}
              />
            </label>

            <label className="field">
              <span className="field-label">
                Remind me before expiry: <strong>{leadDays} day{leadDays > 1 ? 's' : ''}</strong>
              </span>
              <input
                type="range"
                min={1}
                max={5}
                value={leadDays}
                onChange={(e) => setLeadDays(Number(e.target.value))}
                style={{ width: '100%', accentColor: 'var(--primary)' }}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'var(--ink-muted)' }}>
                <span>1 day</span>
                <span>3 days</span>
                <span>5 days</span>
              </div>
            </label>
          </div>
        </aside>
      </div>
    </div>
  );
}
