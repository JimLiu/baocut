import { createIcon } from '@react-spectrum/s2';

/** 减号图标（步进按钮的「慢一点」）：S2 只有 `Add`，按原型 icons.jsx `minus` 取它去掉竖杠的那一笔。 */
export const MinusIcon = createIcon((props) => (
  <svg {...props} viewBox="0 0 20 20">
    <path
      fill="var(--iconPrimary, currentColor)"
      d="m16.25,9.25H3.75c-.41406,0-.75.33594-.75.75s.33594.75.75.75h12.5c.41406,0,.75-.33594.75-.75s-.33594-.75-.75-.75Z"
    />
  </svg>
));
