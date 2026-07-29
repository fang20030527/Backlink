interface StatusCardProps {
  value: number;
  label: string;
  tone: 'ink' | 'warning' | 'success';
}

export function StatusCard({ value, label, tone }: StatusCardProps) {
  return (
    <article className={`metric metric--${tone}`}>
      <strong>{value.toLocaleString('en-US')}</strong>
      <span>{label}</span>
    </article>
  );
}
