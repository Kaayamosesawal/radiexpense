// What each paid tier opens. Shared by the app and the server. `staff` = accounts besides the owner.
export const PLANS = {
  free:     { label: 'Free',     staff: 0,  branches: 1, features: [] },
  silver:   { label: 'Silver',   staff: 3,  branches: 1, features: ['team', 'accounting'] },
  gold:     { label: 'Gold',     staff: 7,  branches: 2, features: ['team', 'accounting', 'efris', 'multibranch'] },
  platinum: { label: 'Platinum', staff: 11, branches: 4, features: ['team', 'accounting', 'efris', 'multibranch'] },
};
// `biz.isPro` = a paid plan that has not expired. A paid account with no known tier gets the lowest paid one.
export const planOf = (biz) => (!biz.isPro ? 'free' : PLANS[biz.owner?.tier] ? biz.owner.tier : 'silver');
export const hasFeature = (biz, feature) => PLANS[planOf(biz)].features.includes(feature);