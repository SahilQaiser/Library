/** Small muted line under a description an AI drafted. */
export default function AiNote({ className = "" }: { className?: string }) {
  return <p className={`text-xs text-muted ${className}`}>Description written with AI. It may contain mistakes.</p>;
}
