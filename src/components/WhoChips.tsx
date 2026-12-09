import { PeopleChips } from "./Pickers";

/** On a day where the group splits: "Everyone", or one person's view of the day. Shown on this device only. */
export function WhoChips({ people, viewing, onViewing, className = "mt-2 pr-3 pl-14" }: { people: string[]; viewing?: string; onViewing: (person: string | undefined) => void; className?: string }) {
  return <PeopleChips people={people} everyone="Everyone" isOn={(t) => (t === undefined ? !viewing : viewing === t)} onPick={onViewing} size="sm" className={className} label="Whose day to show" />;
}
