import type { ReactNode } from "react";

/** 全插件统一的线性图标：16 像素、1.75 线宽、跟随文字颜色。 */
function Icon(props: { children: ReactNode }): ReactNode {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ display: "block" }}
    >
      {props.children}
    </svg>
  );
}

export const UndoIcon = () => (
  <Icon>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </Icon>
);

export const RedoIcon = () => (
  <Icon>
    <path d="m15 14 5-5-5-5" />
    <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
  </Icon>
);

/** 待核对：空心圆。 */
export const ReviewSuggestedIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="8" />
  </Icon>
);

/** 已核对原文：圆内一个勾。 */
export const ReviewCheckedIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="8" />
    <path d="m8.5 12 2.5 2.5 4.5-5" />
  </Icon>
);

/** 已方法学评价：盾牌内一个勾。 */
export const ReviewAppraisedIcon = () => (
  <Icon>
    <path d="M12 3 5 6v5.5c0 4.5 3 7.7 7 9.5 4-1.8 7-5 7-9.5V6z" />
    <path d="m9 12 2 2 4-4.5" />
  </Icon>
);

/** 存在争议：三角感叹号。 */
export const ReviewDisputedIcon = () => (
  <Icon>
    <path d="M12 4 3 20h18z" />
    <path d="M12 10v5m0 2.5v.01" />
  </Icon>
);

/** 来源失效：圆内一个叉。 */
export const ReviewBrokenIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="8" />
    <path d="m9.5 9.5 5 5m0-5-5 5" />
  </Icon>
);

/** 自动排版：几个节点按层连起来。 */
export const LayoutIcon = () => (
  <Icon>
    <rect x="3" y="9" width="6" height="6" rx="1" />
    <rect x="15" y="3" width="6" height="6" rx="1" />
    <rect x="15" y="15" width="6" height="6" rx="1" />
    <path d="M9 12h3m0-6v12m0-12h3m-3 12h3" />
  </Icon>
);
