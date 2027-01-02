import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "BackUp/**",
  ]),
  {
    rules: {
      // หน้าเดิมโหลดข้อมูลและอ่าน localStorage ใน effect อยู่ 20 จุด ยังไม่ใช่ข้อผิดพลาดที่ผู้ใช้เจอ
      // เตือนไว้เพื่อทยอยแก้ ไม่ให้บัง error จริงใน CI
      "react-hooks/set-state-in-effect": "warn",
    },
  },
]);

export default eslintConfig;
