import { GroupTournamentClient } from "./page-client";

export function generateStaticParams() {
  return [{ groupSlug: "_" }];
}

export default function GroupTournamentPage() {
  return <GroupTournamentClient />;
}
