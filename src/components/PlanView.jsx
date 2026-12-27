import { Plus, Utensils, Calendar } from 'lucide-react';
import { suggestMealsFromInventory } from '../utils/freshmateHelpers';

export default function PlanView({
  items,
  plannedMeals,
  household,
  onAddPlannedMeal,
  onRemovePlannedMeal,
  onAddShopItem,
}) {
  const suggestions = suggestMealsFromInventory(items);
  const todayLabel = new Date().toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  });

  return (
    <div className="fm-page">
      <div className="fm-page-head">
        <div>
          <h1 className="fm-page-title">Plan</h1>
          <p className="fm-page-sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Calendar size={14} /> Today · {todayLabel} · Ingredient-first (excludes expired Use by items)
          </p>
        </div>
      </div>

      {household.mode === 'shared' && (
        <div className="fm-card" style={{ background: 'var(--bg-subtle)' }}>
          <span className="fm-eyebrow">Optional cooking duty</span>
          <div style={{ fontWeight: 700, marginTop: 4 }}>
            {household.cookDuty ? `Today: ${household.cookDuty}` : 'Unassigned — manage in Household menu'}
          </div>
        </div>
      )}

      {plannedMeals.length > 0 && (
        <div className="fm-card-soft">
          <div className="fm-eyebrow" style={{ marginBottom: 8 }}>Planned for today</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {plannedMeals.map((meal) => (
              <div key={meal} className="fm-section-head">
                <span style={{ fontWeight: 700, fontSize: '0.98rem' }}>{meal}</span>
                <button className="fm-link-btn" onClick={() => onRemovePlannedMeal(meal)}>
                  Remove
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="fm-section-head">
        <h2 className="fm-section-title">Suggestions from your kitchen</h2>
      </div>

      <div className="fm-grid-2">
        {suggestions.map((meal) => (
          <div
            key={meal.id}
            className={meal.canCookNow ? 'fm-card-soft' : 'fm-card'}
            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
          >
            <div className="fm-item-top">
              <strong style={{ fontSize: '1rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Utensils size={15} color="#237a57" />
                {meal.title}
              </strong>
              {meal.usesExpiringSoon && (
                <span className="fm-status-pill fm-status-soon">Uses soon</span>
              )}
              {!meal.usesExpiringSoon && meal.canCookNow && (
                <span className="fm-status-pill fm-status-fresh">Ready</span>
              )}
            </div>

            <div style={{ fontSize: '0.84rem', color: 'var(--primary-ink)', fontWeight: 600 }}>
              Have: {meal.have.length ? meal.have.join(', ') : 'none recorded yet'}
            </div>
            {meal.missing.length > 0 && (
              <div style={{ fontSize: '0.83rem', color: 'var(--ink-secondary)' }}>
                Check: {meal.missing.join(', ')}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 'auto', paddingTop: 6, flexWrap: 'wrap' }}>
              <button className="fm-btn-primary" onClick={() => onAddPlannedMeal(meal.title)}>
                Add to today&apos;s meals
              </button>
              {meal.missing.length > 0 && (
                <button
                  className="fm-btn-secondary"
                  onClick={() =>
                    meal.missing.forEach((m) =>
                      onAddShopItem(m[0].toUpperCase() + m.slice(1), 'Pantry', `For ${meal.title}`, '1')
                    )
                  }
                >
                  <Plus size={14} /> Missing to Shop
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
