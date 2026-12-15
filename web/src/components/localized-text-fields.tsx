import {
  translationLanguages,
  type LocalizedText,
} from "../lib/localized-text";

export function LocalizedTextFields({
  label,
  values,
  maxLength,
  multiline = false,
  disabled = false,
  onChange,
}: {
  label: string;
  values?: LocalizedText;
  maxLength: number;
  multiline?: boolean;
  disabled?: boolean;
  onChange: (values: LocalizedText) => void;
}) {
  const Field = multiline ? "textarea" : "input";
  return (
    <fieldset className="cm-wide" disabled={disabled}>
      <legend>{label}</legend>
      <div className="cm-form">
        {translationLanguages.map(([language, name]) => (
          <label key={language}>
            <span lang={language}>{name}</span>
            <Field
              lang={language}
              dir={language === "ar" ? "rtl" : "ltr"}
              maxLength={maxLength}
              value={values?.[language] ?? ""}
              onChange={(event) =>
                onChange({ ...values, [language]: event.target.value })
              }
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}
