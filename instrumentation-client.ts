import { initBotId } from "botid/client/core";

initBotId({
  protect: [
    { path: "/api/extract-vocab", method: "POST" },
    { path: "/api/generate-comprehension", method: "POST" },
    { path: "/api/generate-image", method: "POST" },
    { path: "/api/generate-maths", method: "POST" },
    { path: "/api/generate-verbal", method: "POST" },
    { path: "/api/grade-comprehension", method: "POST" },
  ],
});