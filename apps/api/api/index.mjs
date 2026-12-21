// Vercel 函数:所有请求都由 dist/serverless.mjs 里的 Fastify 应用处理(vercel.json 把路径都改写到这里)
export { default } from "../dist/serverless.mjs";
