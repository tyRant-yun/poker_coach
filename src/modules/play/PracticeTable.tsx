import { Board } from "../../shared/ui";
import { positions, streetNames } from "./domain";
import type { HandView, PublicFrame } from "./domain";
import s from "./PracticeTable.module.css";

export function PracticeTable({
  view,
  hidden,
  thinking,
  frame,
  frameLabel,
}: {
  view: HandView;
  hidden: boolean;
  thinking?: number;
  frame?: PublicFrame;
  frameLabel?: string;
}) {
  const unit = view.sng?.bigBlind ?? 100;
  const amount = (n: number) => `${(n / unit).toFixed(n % unit ? 2 : 0)} bb`;
  const actor = thinking ?? view.actor;
  return (
    <div
      className={s.table}
      hidden={hidden}
      aria-label="当前牌桌"
      data-players={view.players}
    >
      <div className={s.felt} aria-hidden="true" />
      <div className={s.board}>
        <span className={s.potLabel} title="总底池含本街桌上已投入额">
          总底池
        </span>
        <strong className={s.pot} aria-label={`总底池 ${amount(view.pot)}`}>
          {amount(view.pot)}
        </strong>
        <div className={s.community} aria-label="公共牌">
          <Board cards={view.board} />
          {Array.from(
            { length: Math.max(0, 5 - view.board.length) },
            (_, i) => (
              <span key={i} className={s.emptyCard} aria-hidden="true" />
            ),
          )}
        </div>
        <span className={s.street}>
          {streetNames[view.street] ?? "本手结束"}
        </span>
      </div>
      {view.stacks.map((stack, i) => {
        const hero = i === view.hero;
        const spot =
          view.players === 2
            ? hero
              ? 0
              : 3
            : (i - view.hero + view.players) % view.players;
        const folded = !view.active[i] && !view.complete;
        const acting = !view.complete && i === actor;
        const dealer = i === (view.session?.dealerSeat ?? view.players - 1);
        const position = (view.session?.positions ?? positions(view.players))[
          i
        ];
        const cue =
          thinking === i
            ? "正在行动…"
            : frame?.actor === i && frameLabel
              ? frameLabel
              : folded
                ? "已弃牌"
                : view.complete
                  ? "本手结束"
                  : acting
                    ? hero
                      ? "轮到你"
                      : "正在行动…"
                    : stack === 0
                      ? "全下"
                      : "等待行动";
        return (
          <div key={i} className={s.player} data-spot={spot}>
            <div
              className={`${s.seat} ${hero ? s.hero : ""} ${folded ? s.folded : ""} ${acting ? s.acting : ""}`}
              data-seat={i}
              data-position={position}
              data-hero={hero}
              data-dealer={dealer}
              data-player-id={view.session?.playerIds[i] ?? `legacy-${i}`}
            >
              <div className={s.holeCards}>
                {hero ? (
                  <Board cards={view.heroCards} />
                ) : view.complete && view.trainingRevealed?.[i]?.length ? (
                  <span aria-label="Bot手后训练秀牌">
                    <Board cards={view.trainingRevealed[i]} />
                  </span>
                ) : view.revealed[i]?.length ? (
                  <Board cards={view.revealed[i]} />
                ) : (
                  <span className={s.backs} aria-label="对手手牌未公开">
                    <i aria-hidden="true" />
                    <i aria-hidden="true" />
                  </span>
                )}
              </div>
              <div className={s.plaque}>
                <div className={s.identity}>
                  <strong>{hero ? "Hero" : `对手 ${i + 1}`}</strong>
                  <span>
                    {position}
                    {dealer && (
                      <b className={s.dealer} title="按钮">
                        D
                      </b>
                    )}
                  </span>
                </div>
                <strong className={s.stack}>{amount(stack)}</strong>
                <span className={s.cue} title={cue}>
                  {cue}
                </span>
              </div>
            </div>
            {view.bets[i] > 0 && (
              <div
                className={s.bet}
                data-bet-seat={i}
                aria-label={`${hero ? "Hero" : `对手 ${i + 1}`}本街已投入 ${amount(view.bets[i])}`}
              >
                <i
                  key={
                    frame?.actor === i && frame.kind === "player-acted"
                      ? frame.id
                      : "rest"
                  }
                  className={`${s.chips} ${frame?.actor === i && frame.kind === "player-acted" ? s.chipMove : ""}`}
                  aria-hidden="true"
                />
                <span>{amount(view.bets[i])}</span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
