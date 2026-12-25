# Tailwind-X

[![npm](https://img.shields.io/npm/v/@tailwind-x/core)](https://www.npmjs.com/package/@tailwind-x/core)
[![Release](https://github.com/freestylejs/tx/actions/workflows/release.yml/badge.svg?branch=main)](https://github.com/freestylejs/tx/actions/workflows/release.yml)
[![License](https://img.shields.io/npm/l/@tailwind-x/core)](LICENSE)

[English](README.md) | 한국어

Tailwind 클래스를 타입이 있는 TypeScript 스타일로 작성합니다. Tailwind-X는 프로젝트에 설치된 Tailwind로 빌드 시점에 스타일을 컴파일하므로, 배포되는 것은 일반 CSS이고 정적 스타일은 JavaScript를 더하지 않습니다.

## 설치

### 요구 사항

- Linux, macOS 또는 Windows의 Node.js `^22.18.0`, `^24.11.0` 또는 `>=26.0.0`
- 프로젝트에 설치된 Tailwind CSS 4.x와 `@tailwindcss/oxide` 4.x
- 모듈을 컴파일하는 빌드 도구 하나: Vite 8, webpack 5, 또는 webpack 모드의 Next.js 16. PostCSS 8 플러그인과 `tx build`는 CSS와 타입만 만듭니다.
- 생성된 타입으로 검사하려면 TypeScript 5.0 이상

```bash
pnpm add -D @tailwind-x/core tailwindcss @tailwindcss/oxide vite
pnpm add @tailwind-x/runtime
npx tx init
npx tx prepare
```

`tx init`은 `tx.config.ts`와 Tailwind를 불러오는 `src/styles.css`를 만들고, `.gitignore`와 tsconfig를 갱신한 뒤 다음 단계를 알려 줍니다. `tx prepare`는 편집기와 `tsc`가 읽는 타입을 `.tx/`에 만듭니다. `.tx/`는 커밋하거나 직접 고치지 마세요. 설치된 도구의 버전은 `npx tx doctor`로 확인합니다.

## 첫 스타일

```tsx file=src/Button.tsx
import { tx } from "@tailwind-x/core";

const styles = tx.create({
  button: {
    padding: "p-4",
    borderRadius: "rounded-lg",
    $hover: { backgroundColor: "bg-blue-600" },
  },
});

export const Button = () => <button {...tx.props(styles.button)}>Save</button>;
```

스타일 값은 **프로젝트에 설치된** Tailwind의 클래스입니다. `padding: "p-4"`, `backgroundColor: "bg-red-500"`처럼 쓰고, 임의 값은 `padding: "p-[1rem]"`처럼 씁니다. `"1rem"` 같은 일반 CSS 값은 오류(`TX1201`)입니다. 이제 `tx`를 호출하는 모듈을 컴파일하도록 Vite를 설정합니다.

```ts
// vite.config.ts
import tx from "@tailwind-x/core/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [tx()] });
```

애플리케이션 진입점에서 스타일시트를 한 번 불러온 뒤(`import "./styles.css";`) 개발할 때는 `npx vite`, 배포용으로는 `npx vite build`를 실행합니다. `package.json`에는 `"type": "module"`을 설정하세요. 다른 빌드 도구는 [통합 가이드](docs/guides/integrations.md)에 있습니다.

## 동작 방식

스타일은 TypeScript에서 `tx.*`로 작성합니다. 빌드할 때 Tailwind-X가 이를 읽어 모든 클래스를 프로젝트의 Tailwind로 확인하고, CSS는 그 Tailwind가 만듭니다. 결과를 빌드 시점에 알 수 있는 스타일은 클래스 문자열이 됩니다. 실행 중에 정해지는 선택(recipe의 variant, 호출자가 넘긴 스타일, 변수)만 `@tailwind-x/runtime`의 작은 import를 남깁니다.

- **기준은 프로젝트의 Tailwind입니다.** Tailwind-X에는 클래스, variant, 테마 값의 목록이 없습니다. 그래서 직접 만든 `@theme`, `@utility`, 플러그인도 그대로 동작하고 타입이 붙습니다.
- **실수는 빌드 오류가 됩니다.** 없는 클래스, 잘못된 키 아래의 클래스, 빠진 토큰은 위치와 해결 방법이 함께 표시됩니다.
- **나중에 쓴 값이 이깁니다.** 병합 규칙은 클래스 단위로 하나뿐이며, 빌드 시점과 실행 시점의 결과가 같습니다.
- **브라우저에 스타일 엔진이 없습니다.** 런타임은 Tailwind를 해석하거나 CSS를 만들지 않으며, 정적 스타일만 있는 모듈은 아무것도 불러오지 않습니다.
- **라이브러리도 스타일을 배포할 수 있습니다.** `tx package`로 만든 디자인 시스템은 다른 앱이 연결해 테마를 바꾸거나, 일반 CSS와 JavaScript로 불러올 수 있습니다.

Tailwind-X는 Tailwind 자체의 빌드 통합을 대신합니다. 같은 스타일시트에 `@tailwindcss/vite`나 `@tailwindcss/postcss`를 함께 쓰지 마세요.

## 토큰과 테마

```ts file=src/design.ts
import { tx } from "@tailwind-x/core";

export const tokens = tx.defineTokens({
  color: {
    surface: tx.token(),
    foreground: tx.token(),
    accent: tx.token(),
  },
  radius: {
    panel: tx.token(),
  },
});

export const appTheme = tx.createTheme(
  tokens,
  {
    color: {
      surface: ["#ffffff", "#111318"],
      foreground: ["#111318", "#f7f8fa"],
      accent: ["#315efb", "#8aa4ff"],
    },
    radius: { panel: "0.75rem" },
  },
  { defaultMode: "system" },
);

export const styles = tx.create({
  root: {
    backgroundColor: tokens.color.surface,
    color: tokens.color.foreground,
    borderRadius: tokens.radius.panel,
    $hover: { backgroundColor: tokens.color.accent },
  },
});
```

`tx.props(styles.root)`처럼 완전히 정적인 호출은 컴파일할 때 일반 객체가 됩니다.

## 예제

[`examples/`](examples/)에는 공개 패키지만 사용하는 앱이 세 개 있습니다. 각 README에 기능별 파일 위치와 실행 방법이 있습니다.

- [`examples/design-system`](examples/design-system): 토큰, 테마, recipe, Style Contract를 갖추고 `tx package`로 배포하는 컴포넌트 라이브러리
- [`examples/dashboard`](examples/dashboard): 이 디자인 시스템을 연결하고 테마를 바꾼 "Northwind Billing" 앱
- [`examples/react`](examples/react): 진입점 두 개와 시나리오 모음, 실시간 갱신 실습이 있는 앱

[플레이그라운드](app/playground)에서는 브라우저에서 작은 프로젝트를 고치면서 Tailwind-X가 만드는 CSS, JavaScript, 타입, 진단을 볼 수 있습니다. `pnpm playground`로 실행합니다.

## 문서

자세한 문서는 영어로 제공됩니다.

- [시작하기](docs/getting-started.md)와 [작업별 가이드](docs/guides/tasks/)
- [키 참조](docs/reference/keys.md): 클래스를 어느 키 아래에 쓰는지
- [설정](docs/reference/configuration.md), [명령줄](docs/reference/cli.md), [진단 코드](docs/reference/diagnostics.md), [공개 API](docs/reference/public-api.md)
- [전체 문서 목록](docs/README.md)

## 기여

개발 환경과 검사, changeset은 [`CONTRIBUTING.md`](CONTRIBUTING.md)에 있습니다. 참여하는 모든 사람은 [행동 강령](CODE_OF_CONDUCT.md)을 따릅니다. 취약점은 [`SECURITY.md`](SECURITY.md)의 안내대로 비공개로 알려 주세요.

## 라이선스

MIT
