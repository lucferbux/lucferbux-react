import { cx } from "../../utils/cx";
import FlatButtonLink from "../buttons/FlatButtonLink";
import { useLocalePath } from "../../i18n/useLocalePath";

interface InfoBoxProps {
  title: string;
  description: string;
  /** Dark text in light mode, for a section with a pale background. */
  darkColor?: boolean;
  /** Dark text in both modes, over a wave that stays bright in dark mode. */
  onBrightWave?: boolean;
  displayButton: boolean;
  iconButton?: string;
  textButton?: string;
  linkButton?: string;
}

export default function InfoBox({
  title,
  description,
  darkColor,
  onBrightWave,
  displayButton,
  iconButton,
  textButton,
  linkButton,
}: InfoBoxProps) {
  const localePath = useLocalePath();

  return (
    <div className="grid h-fit max-w-[360px] gap-5 text-white max-md:gap-2.5 max-md:text-center">
      <h2
        className={cx(
          "text-[32px] font-bold max-xs:text-[24px]",
          onBrightWave
            ? "text-black"
            : cx(darkColor ? "text-black" : "text-white", "dark:text-white")
        )}
      >
        {title}
      </h2>
      <p
        className={cx(
          "text-[17px] font-normal leading-[130%] max-xs:text-[15px] max-xs:leading-[100%]",
          onBrightWave
            ? "text-black"
            : cx(
                darkColor ? "text-black/70" : "text-white",
                "dark:text-white/80"
              )
        )}
      >
        {description}
      </p>
      {displayButton && (
        <div className="relative flex justify-start max-xl:mb-10 max-xl:justify-center">
          <FlatButtonLink
            icon={iconButton ?? "news"}
            text={textButton ?? "News"}
            link={localePath(`/${linkButton ?? "news"}`)}
          />
        </div>
      )}
    </div>
  );
}
