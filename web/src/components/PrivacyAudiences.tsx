import { AUDIENCES, EVERYONE, type Audience, type Audiences, type PrivacyItem, type PrivacySettings } from "../../../shared/privacy";
import { AUDIENCE_LABELS, PRIVACY_LABELS } from "../lib/privacyLabels";

/** Ticking or unticking one audience. Public includes the others, so ticking it ticks them too. */
export function withAudience(current: Audiences, audience: Audience, on: boolean): Audiences {
  if (audience === "public") return on ? EVERYONE : { ...current, public: false };
  return { ...current, [audience]: on };
}

/** One row per item, one checkbox per audience. Public includes the other two, which are then locked on. */
export function PrivacyAudiences(props: {
  caption: string;
  items: readonly PrivacyItem[];
  value: PrivacySettings;
  onChange: (next: PrivacySettings) => void;
}) {
  const { value, onChange } = props;
  return (
    <div className="table-scroll">
      <table className="privacy-table">
        <caption>{props.caption}</caption>
        <thead>
          <tr>
            <th scope="col">Item</th>
            {AUDIENCES.map((a) => (
              <th key={a} scope="col">{AUDIENCE_LABELS[a]}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.items.map((item) => (
            <tr key={item}>
              <th scope="row">{PRIVACY_LABELS[item]}</th>
              {AUDIENCES.map((a) => (
                <td key={a}>
                  <input
                    type="checkbox"
                    aria-label={`${PRIVACY_LABELS[item]}: ${AUDIENCE_LABELS[a].toLowerCase()}`}
                    checked={value[item][a]}
                    disabled={a !== "public" && value[item].public}
                    onChange={(e) => onChange({ ...value, [item]: withAudience(value[item], a, e.target.checked) })}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
