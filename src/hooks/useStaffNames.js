import { useEffect, useMemo, useState } from 'react';
import { listTeam } from '../firebase/teamApi.js';

/** { uid: full name } for the owner, the logged-in user and (where this role may read it) the rest of the team. */
export default function useStaffNames(biz) {
  const [team, setTeam] = useState([]);
  useEffect(() => {
    if (!biz.ownerUid) return undefined;
    let active = true;
    listTeam(biz.ownerUid).then((t) => active && setTeam(t), () => {});   // no access: only the names below
    return () => { active = false; };
  }, [biz.ownerUid]);

  return useMemo(() => {
    const names = Object.fromEntries(team.filter((m) => m.fullName).map((m) => [m.uid, m.fullName]));
    if (biz.owner?.fullName) names[biz.ownerUid] = biz.owner.fullName;
    if (biz.uid && biz.userName) names[biz.uid] = biz.userName;
    return names;
  }, [team, biz.owner?.fullName, biz.ownerUid, biz.uid, biz.userName]);
}
