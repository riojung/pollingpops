import {
  PresentationSlideTransitionSchema,
  type PresentationSlideTransition,
} from "@openround/contracts";
import { useId } from "react";
import { useLocale } from "../locale-provider";
import styles from "./presentation-transition-control.module.css";

export function PresentationTransitionControl({
  value,
  onChange,
  disabled,
}: {
  value: PresentationSlideTransition;
  onChange: (transition: PresentationSlideTransition) => void;
  disabled?: boolean;
}) {
  const { t } = useLocale();
  const selectId = useId();
  const helpId = `${selectId}-help`;

  return (
    <div className={styles.control}>
      <label className="field-label" htmlFor={selectId}>
        {t("live.experience.stageTransition")}
      </label>
      <select
        aria-describedby={helpId}
        className="select"
        disabled={disabled}
        id={selectId}
        onChange={(event) => {
          const transition = PresentationSlideTransitionSchema.safeParse(event.currentTarget.value);
          if (transition.success) onChange(transition.data);
        }}
        value={value}
      >
        {PresentationSlideTransitionSchema.options.map((option) => (
          <option key={option} value={option}>
            {t(`live.experience.stageTransition.${option}`)}
          </option>
        ))}
      </select>
      <p className={styles.help} id={helpId}>
        {t("live.experience.stageTransitionHelp")}
      </p>
    </div>
  );
}
