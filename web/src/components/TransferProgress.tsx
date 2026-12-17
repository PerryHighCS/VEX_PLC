/** A bar with the current step written on it. Without a percentage it only shows that work is under way. */
export default function TransferProgress({ label, message, percent }: { label: string; message: string; percent?: number }) {
  return <div className="transfer-progress">
    <progress aria-label={label} aria-valuetext={message} max={100} value={percent} />
    <span role="status">{message}</span>
  </div>;
}
