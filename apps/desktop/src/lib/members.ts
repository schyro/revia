import { useEffect, useState } from "react";
import type * as Y from "yjs";
import { create } from "zustand";
import { githubGet } from "./auth-api";
import { activeTeamspace, devMode, useSession, userColor } from "./session";
import { workspaceDoc } from "./workspace";

export type Member = { id: number; login: string; avatarUrl: string };

/**
 * Directory of people in the workspace doc (`members`: id -> { login, avatarUrl }),
 * so every member can show names for Person values, even without access to the
 * collaborator list.
 */
function directory(): Y.Map<{ login: string; avatarUrl: string }> {
  return workspaceDoc.getMap("members");
}

/** Records a person in the shared directory if missing or changed. */
export function publishMember(member: Member) {
  const map = directory();
  const current = map.get(String(member.id));
  if (current?.login === member.login && current.avatarUrl === member.avatarUrl) return;
  map.set(String(member.id), { login: member.login, avatarUrl: member.avatarUrl });
}

function useDirectory(): Member[] {
  const [members, setMembers] = useState<Member[]>([]);
  useEffect(() => {
    const map = directory();
    const read = () =>
      setMembers([...map.entries()].map(([id, m]) => ({ id: Number(id), login: m.login, avatarUrl: m.avatarUrl })));
    read();
    map.observe(read);
    return () => map.unobserve(read);
  }, []);
  return members;
}

type MembersState = {
  /** Members per teamspace repo id. */
  byRepo: Record<number, Member[]>;
  /** People seen through presence in each teamspace, used when the collaborator list is not available. */
  seen: Record<number, Record<number, Member>>;
  setRepoMembers: (repoId: number, members: Member[]) => void;
  remember: (repoId: number, member: Member) => void;
};

export const useMembersStore = create<MembersState>()((set) => ({
  byRepo: {},
  seen: {},
  setRepoMembers: (repoId, members) => set((s) => ({ byRepo: { ...s.byRepo, [repoId]: members } })),
  remember: (repoId, member) => set((s) => {
    const repo = s.seen[repoId];
    const known = repo?.[member.id];
    if (known?.login === member.login && known.avatarUrl === member.avatarUrl) return s;
    return { seen: { ...s.seen, [repoId]: { ...repo, [member.id]: member } } };
  }),
}));

const loading = new Set<number>();

/**
 * Members of the active teamspace for Person properties: the data repo's
 * collaborators (needs write access), plus the signed-in user and anyone seen
 * through presence.
 */
export function useMembers(): Member[] {
  const repoId = useSession((s) => s.activeRepoId);
  const user = useSession((s) => s.user);
  const byRepo = useMembersStore((s) => s.byRepo);
  const seen = useMembersStore((s) => s.seen);
  const setRepoMembers = useMembersStore((s) => s.setRepoMembers);
  const shared = useDirectory();

  useEffect(() => {
    const teamspace = activeTeamspace();
    if (!teamspace || !user || devMode || byRepo[teamspace.repoId] || loading.has(teamspace.repoId)) return;
    loading.add(teamspace.repoId);
    githubGet<{ id: number; login: string; avatar_url: string }[]>(`/repos/${teamspace.fullName}/collaborators?per_page=100`)
      .then((list) => setRepoMembers(teamspace.repoId, list.map((c) => ({ id: c.id, login: c.login, avatarUrl: c.avatar_url }))))
      // Without write access GitHub refuses the list; fall back to known people.
      .catch(() => setRepoMembers(teamspace.repoId, []))
      .finally(() => loading.delete(teamspace.repoId));
  }, [repoId, user, byRepo, setRepoMembers]);

  const all = new Map<number, Member>();
  for (const m of repoId !== null ? (byRepo[repoId] ?? []) : []) all.set(m.id, m);
  for (const m of shared) if (!all.has(m.id)) all.set(m.id, m);
  for (const m of Object.values(repoId !== null ? (seen[repoId] ?? {}) : {})) if (!all.has(m.id)) all.set(m.id, m);
  if (user && !all.has(user.id)) all.set(user.id, { id: user.id, login: user.login, avatarUrl: user.avatarUrl });
  return [...all.values()].sort((a, b) => a.login.localeCompare(b.login));
}

/** Avatar data for a member id stored in a Person value. */
export function memberAvatar(members: Member[], id: string) {
  const member = members.find((m) => String(m.id) === id);
  return member
    ? { login: member.login, avatar: member.avatarUrl, color: userColor(member.id) }
    : { login: "unknown", avatar: "", color: userColor(Number(id) || 0) };
}
