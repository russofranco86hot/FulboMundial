import { GroupCardClient } from "./page-client";

export function generateStaticParams() {
  return [{ groupSlug: "_" }];
}

export default function GroupCardPage() {
  return <GroupCardClient />;
}
