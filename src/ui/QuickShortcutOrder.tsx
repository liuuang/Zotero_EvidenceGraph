import { t } from "./l10n";
import { Swatch } from "./common";
import { Hint, useNodeTypes, useRelations } from "./settings";
import { useShortcutOrder } from "./useShortcutOrder";

type OrderGroup = "nodeTypes" | "relations";
type RowLabel = { label: string; color?: string };

function ShortcutOrderGroup({
  group,
  title,
  describe,
}: {
  group: OrderGroup;
  title: string;
  describe: (id: string) => RowLabel;
}) {
  const sorting = useShortcutOrder(group);

  return (
    <section className="rg-quick-order-group" data-testid={`quick-shortcut-order-${group}`}>
      <h4>{title}</h4>
      <ul className="rg-quick-order-list" aria-label={title}>
        {sorting.catalogue.map((id) => {
          const number = sorting.numberFor(id);
          const { label, color } = describe(id);
          return (
            <li
              key={id}
              {...sorting.handlers(id)}
              className="rg-settings-row rg-catalog-row rg-quick-order-item"
              data-shortcut-id={id}
            >
              {number === null ? (
                <span className="rg-quick-order-key" aria-hidden="true" />
              ) : (
                <kbd className="rg-quick-order-key">{number}</kbd>
              )}
              {color && <Swatch color={color} />}
              <span className="rg-quick-order-label">{label}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function QuickShortcutOrder() {
  const nodeTypes = useNodeTypes();
  const relations = useRelations();
  const relationRows = new Map<string, RowLabel>(
    relations.listed.map((id) => [id, { label: relations.label(id), color: relations.color(id) }]),
  );

  return (
    <details className="rg-quick-order" data-testid="quick-shortcut-order">
      <summary>{t("settings-quick-number-order")}</summary>
      <Hint>{t("settings-quick-order-note")}</Hint>
      <ShortcutOrderGroup
        group="nodeTypes"
        title={t("settings-quick-order-types")}
        describe={(id) => ({ label: nodeTypes.label(id), color: nodeTypes.color(id) })}
      />
      <ShortcutOrderGroup
        group="relations"
        title={t("settings-quick-order-relations")}
        describe={(id) => relationRows.get(id) ?? { label: id }}
      />
    </details>
  );
}
