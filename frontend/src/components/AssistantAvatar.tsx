import clsx from "clsx";

export default function AssistantAvatar({
  active = false,
  size = 64,
}: {
  active?: boolean;
  size?: number;
}) {
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }}>
      <div
        className={clsx(
          "absolute inset-0 rounded-full border border-neon/25",
          active ? "animate-[spin_5s_linear_infinite]" : "animate-[spin_18s_linear_infinite]"
        )}
        style={{ borderStyle: "dashed" }}
      />
      <div className="absolute inset-[10%] rounded-full border border-emerald/30" />
      <div className="absolute inset-[18%] rounded-full bg-neon/10 blur-md" />
      <div
        className="absolute inset-[26%] rounded-full border border-neon/50"
        style={{ boxShadow: "0 0 18px rgba(57,255,136,0.35), inset 0 0 14px rgba(57,255,136,0.25)" }}
      />
      <div className="absolute inset-[38%] rounded-full bg-neon/80 shadow-glow" />
      <span className="absolute inset-[6%] rounded-full border border-neon/20 animate-pulseRing" />
      {active && (
        <span className="absolute inset-[2%] rounded-full border-t-2 border-neon/70 animate-spin" />
      )}
    </div>
  );
}
