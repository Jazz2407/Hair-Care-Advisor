import { useMemo, useState } from 'react';
import { Clock, Users, ChefHat, ShoppingBag, X, Check, Flame } from 'lucide-react';
import { RECIPES } from '../data/seedData';
import { getFreshnessTier } from '../utils/dateParser';

export default function RecipesView({
  items,
  onCookRecipe,
  onAddMissingToShop,
}) {
  const [mealFilter, setMealFilter] = useState('All');
  const [timeFilter, setTimeFilter] = useState('all'); // 'all' | '15' | '25'
  const [dietFilter, setDietFilter] = useState('All');
  const [onlyAlmostReady, setOnlyAlmostReady] = useState(false);
  const [activeRecipeId, setActiveRecipeId] = useState(null);

  const rankedRecipes = useMemo(() => {
    const byKey = new Map();
    for (const item of items) {
      if (!item.key) continue;
      const tier = getFreshnessTier(item.expiryDate);
      const prev = byKey.get(item.key);
      if (!prev || tier.days < prev.days) {
        byKey.set(item.key, { item, days: tier.days, tierKey: tier.key });
      }
    }

    return RECIPES.map((recipe) => {
      const matched = [];
      const rescued = [];
      const missing = [];

      for (const ing of recipe.ingredients) {
        const hit = byKey.get(ing.key);
        if (hit) {
          matched.push({ ...ing, item: hit.item, days: hit.days, tierKey: hit.tierKey });
          if (hit.days <= 4) {
            rescued.push({ ...ing, item: hit.item, days: hit.days, tierKey: hit.tierKey });
          }
        } else {
          missing.push(ing);
        }
      }

      const urgencyScore = rescued.reduce((sum, r) => sum + (r.days <= 1 ? 5 : 2), 0) + matched.length;
      return {
        ...recipe,
        matched,
        rescued,
        missing,
        urgencyScore,
      };
    }).sort((a, b) => b.urgencyScore - a.urgencyScore);
  }, [items]);

  const filtered = useMemo(() => {
    return rankedRecipes
      .filter((r) => (mealFilter === 'All' ? true : r.mealTypes.includes(mealFilter)))
      .filter((r) => (timeFilter === 'all' ? true : r.cookMinutes <= Number(timeFilter)))
      .filter((r) => (dietFilter === 'All' ? true : r.diet.includes(dietFilter)))
      .filter((r) => (onlyAlmostReady ? r.missing.length <= 2 : true));
  }, [rankedRecipes, mealFilter, timeFilter, dietFilter, onlyAlmostReady]);

  const heroRecipe = filtered[0] || null;
  const restRecipes = heroRecipe ? filtered.slice(1) : [];
  const activeRecipe = rankedRecipes.find((r) => r.id === activeRecipeId) || null;

  return (
    <div>
      <header className="page-header">
        <div>
          <h1 className="page-title">Use It Before You Lose It</h1>
          <p className="page-subtitle">
            Dishes are ranked by how many expiring ingredients they rescue. Click &ldquo;I Cooked This&rdquo; to auto-deduct stock and track ₹ saved.
          </p>
        </div>
      </header>

      {/* Filters */}
      <div className="toolbar" style={{ marginBottom: 22 }}>
        <div className="chip-row">
          {['All', 'Breakfast', 'Lunch', 'Dinner', 'Tiffin', 'Snack'].map((m) => (
            <button
              key={m}
              className={`chip ${mealFilter === m ? 'active' : ''}`}
              onClick={() => setMealFilter(m)}
            >
              {m}
            </button>
          ))}
        </div>

        <div className="chip-row">
          <select
            className="select"
            style={{ width: 'auto', padding: '7px 30px 7px 12px', fontSize: '0.82rem' }}
            value={timeFilter}
            onChange={(e) => setTimeFilter(e.target.value)}
          >
            <option value="all">Any cook time</option>
            <option value="15">≤ 15 min quick</option>
            <option value="25">≤ 25 min</option>
          </select>
          <select
            className="select"
            style={{ width: 'auto', padding: '7px 30px 7px 12px', fontSize: '0.82rem' }}
            value={dietFilter}
            onChange={(e) => setDietFilter(e.target.value)}
          >
            <option value="All">All diets</option>
            <option value="Veg">Veg</option>
            <option value="High-Protein">High-Protein</option>
          </select>
          <button
            className={`chip ${onlyAlmostReady ? 'active' : ''}`}
            onClick={() => setOnlyAlmostReady((v) => !v)}
          >
            Missing ≤ 2
          </button>
        </div>
      </div>

      {/* Top Rescue Hero */}
      {heroRecipe && (
        <section className="recipe-hero">
          <img
            src={heroRecipe.image}
            alt={heroRecipe.title}
            className="recipe-hero-img"
          />
          <div className="recipe-hero-body">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="status-pill urgent">
                <Flame size={12} />
                Best Rescue Match
              </span>
              <span className="status-pill fresh">
                Saves ~₹{heroRecipe.estimatedValueSaved}
              </span>
            </div>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.78rem', fontWeight: 600, lineHeight: 1.15 }}>
              {heroRecipe.title}
            </h2>
            <p style={{ fontSize: '0.92rem', color: 'var(--ink-secondary)' }}>
              {heroRecipe.summary}
            </p>
            <div style={{ display: 'flex', gap: 16, fontSize: '0.82rem', color: 'var(--ink-secondary)', fontWeight: 600 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Clock size={14} /> {heroRecipe.cookMinutes} min
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Users size={14} /> {heroRecipe.servings} servings
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <ChefHat size={14} /> Rescues {heroRecipe.rescued.length} expiring
              </span>
            </div>

            <div className="ing-chips">
              {heroRecipe.rescued.map((r) => (
                <span key={r.key} className="ing-chip rescued">
                  {r.label} ({r.days <= 0 ? 'Today' : `${r.days}d`})
                </span>
              ))}
              {heroRecipe.matched
                .filter((m) => !heroRecipe.rescued.some((r) => r.key === m.key))
                .map((m) => (
                  <span key={m.key} className="ing-chip have">
                    {m.label}
                  </span>
                ))}
              {heroRecipe.missing.map((m) => (
                <span key={m.key} className="ing-chip missing">
                  {m.label}
                </span>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 10, marginTop: 6, flexWrap: 'wrap' }}>
              <button className="btn btn-primary" onClick={() => setActiveRecipeId(heroRecipe.id)}>
                <ChefHat size={16} />
                View &amp; Cook
              </button>
              <button
                className="btn btn-soft"
                onClick={() => onCookRecipe(heroRecipe)}
              >
                <Check size={16} />
                I Cooked This (Auto-Deduct)
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Recipe Grid */}
      {filtered.length === 0 ? (
        <div className="card empty-state">
          <div style={{ fontSize: '2rem', marginBottom: 8 }}>🍳</div>
          <h3 style={{ fontWeight: 700, color: 'var(--ink)' }}>No recipes match those filters</h3>
          <p style={{ fontSize: '0.86rem', marginTop: 4 }}>Loosen the time or meal filter to see more ideas.</p>
        </div>
      ) : (
        <div className="recipe-grid">
          {restRecipes.map((r) => (
            <article key={r.id} className="recipe-card">
              <div className="recipe-card-media">
                <img src={r.image} alt={r.title} />
                <span className={`rescue-tag ${r.rescued.some((x) => x.days <= 1) ? 'urgent' : ''}`}>
                  {r.rescued.length > 0
                    ? `Rescues ${r.rescued.length} expiring`
                    : `${r.matched.length} ingredients ready`}
                </span>
              </div>
              <div className="recipe-card-body">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.76rem', color: 'var(--ink-muted)', fontWeight: 600 }}>
                  <span>{r.cookMinutes} min • {r.mealTypes[0]}</span>
                  <span style={{ color: 'var(--primary)' }}>Save ₹{r.estimatedValueSaved}</span>
                </div>
                <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.22rem', fontWeight: 600, lineHeight: 1.2 }}>
                  {r.title}
                </h3>
                <p style={{ fontSize: '0.83rem', color: 'var(--ink-secondary)' }}>
                  {r.summary}
                </p>

                <div className="ing-chips">
                  {r.rescued.map((ing) => (
                    <span key={ing.key} className="ing-chip rescued">
                      {ing.label.split(' (')[0]} · {ing.days <= 0 ? 'Today' : `${ing.days}d`}
                    </span>
                  ))}
                  {r.missing.slice(0, 2).map((ing) => (
                    <span key={ing.key} className="ing-chip missing">
                      Need {ing.label.split(' (')[0]}
                    </span>
                  ))}
                </div>

                <div style={{ display: 'flex', gap: 8, marginTop: 'auto', paddingTop: 6 }}>
                  <button className="btn btn-primary btn-sm" style={{ flex: 1 }} onClick={() => setActiveRecipeId(r.id)}>
                    Cook Recipe
                  </button>
                  {r.missing.length > 0 && (
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => onAddMissingToShop(r)}
                      title="Add missing items to shopping list"
                    >
                      <ShoppingBag size={14} />
                      +{r.missing.length}
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Recipe Detail Modal */}
      {activeRecipe && (
        <div className="modal-backdrop" onClick={() => setActiveRecipeId(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-hero">
              <img src={activeRecipe.image} alt={activeRecipe.title} />
              <button
                className="modal-close"
                onClick={() => setActiveRecipeId(null)}
                aria-label="Close recipe"
              >
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
                <span className="status-pill fresh">{activeRecipe.cookMinutes} min</span>
                <span className="status-pill soon">Rescues {activeRecipe.rescued.length} expiring</span>
                <span className="status-pill" style={{ background: 'var(--bg)', color: 'var(--ink-secondary)' }}>
                  Saves ~₹{activeRecipe.estimatedValueSaved}
                </span>
              </div>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.65rem', fontWeight: 600 }}>
                {activeRecipe.title}
              </h2>
              <p style={{ fontSize: '0.9rem', color: 'var(--ink-secondary)', marginTop: 6 }}>
                {activeRecipe.summary}
              </p>

              <h3 style={{ fontSize: '0.88rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--ink-muted)', marginTop: 20, marginBottom: 10 }}>
                Ingredients
              </h3>
              <div className="ing-chips">
                {activeRecipe.ingredients.map((ing) => {
                  const isRescued = activeRecipe.rescued.some((r) => r.key === ing.key);
                  const isMatched = activeRecipe.matched.some((m) => m.key === ing.key);
                  return (
                    <span
                      key={ing.key}
                      className={`ing-chip ${isRescued ? 'rescued' : isMatched ? 'have' : 'missing'}`}
                    >
                      {isRescued ? '🔥 ' : isMatched ? '✓ ' : '+ '}
                      {ing.label}
                    </span>
                  );
                })}
              </div>

              <h3 style={{ fontSize: '0.88rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--ink-muted)', marginTop: 20, marginBottom: 10 }}>
                Method
              </h3>
              <ol style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 10, fontSize: '0.9rem', color: 'var(--ink-secondary)' }}>
                {activeRecipe.steps.map((step, idx) => (
                  <li key={idx} style={{ paddingLeft: 4 }}>
                    {step}
                  </li>
                ))}
              </ol>

              <div style={{ display: 'flex', gap: 10, marginTop: 24, flexWrap: 'wrap' }}>
                <button
                  className="btn btn-primary"
                  style={{ flex: 1 }}
                  onClick={() => {
                    onCookRecipe(activeRecipe);
                    setActiveRecipeId(null);
                  }}
                >
                  <Check size={16} />
                  I Cooked This — Auto-Deduct Stock
                </button>
                {activeRecipe.missing.length > 0 && (
                  <button
                    className="btn btn-secondary"
                    onClick={() => onAddMissingToShop(activeRecipe)}
                  >
                    <ShoppingBag size={15} />
                    Add Missing ({activeRecipe.missing.length})
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
