// One-click upstream presets for the admin "Upstreams" form.
// Endpoints, model ids and request formats follow each vendor's public API docs as checked in November 2026
// (BytePlus ModelArk, MiniMax platform, Alibaba Cloud Model Studio, DeepSeek). Vendors rename models often:
// the admin can still edit every field after applying a preset. unit_cost is left at 0: fill in your real contract price.
const J = (o) => JSON.stringify(o);

// Seedance (BytePlus) and MiniMax H3 share the same multimodal "content" array format.
const contentArray = '[{"type":"text","text":"{{prompt}}"}{{...image_url:first}}{{...last_frame_url:last}}{{...reference_urls:ref}}]';
// Seedance 2.x also takes reference videos (2.5: up to 10, total 30 s; 2.5 Flash: 5; 2.0: 3)
const contentArrayV = '[{"type":"text","text":"{{prompt}}"}{{...image_url:first}}{{...last_frame_url:last}}{{...reference_urls:ref}}{{...reference_video_urls:vref}}]';
const contentItems = {
  first: J({ type: 'image_url', image_url: { url: '$URL' }, role: 'first_frame' }),
  last: J({ type: 'image_url', image_url: { url: '$URL' }, role: 'last_frame' }),
  ref: J({ type: 'image_url', image_url: { url: '$URL' }, role: 'reference_image' }),
  audio: J({ type: 'audio_url', audio_url: { url: '$URL' }, role: 'reference_audio' }),
  vref: J({ type: 'video_url', video_url: { url: '$URL' }, role: 'reference_video' }),
};

export const PRESETS = {
  llm: [
    { id: 'deepseek', label: 'DeepSeek V4.1 Flash', name: 'DeepSeek', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-flash', unit: 'k_chars', unit_cost: 0, extra: {},
      note: { zh: '便宜、中文好、速度快，适合做直播间主力。控制台：platform.deepseek.com', en: 'Cheap, fast, strong Chinese. Good primary for live rooms. Console: platform.deepseek.com' } },
    { id: 'qwen', label: 'Qwen (Alibaba Cloud, Singapore)', name: 'Qwen', base_url: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', unit: 'k_chars', unit_cost: 0, extra: {},
      note: { zh: '东南亚语言（马来、印尼、越南、泰语）表现好，适合做备用或主力。用新加坡区的 API Key。', en: 'Strong on Southeast Asian languages. Use a Singapore-region API key.' } },
  ],
  tts: [
    { id: 'minimax-tts', label: 'MiniMax Speech 2.8', name: 'MiniMax TTS', base_url: 'https://api.minimax.io/v1', model: 'speech-2.8-turbo', unit: 'k_chars', unit_cost: 0,
      extra: { path: '/t2a_v2', voice: 'English_Graceful_Lady',
        body_template: '{"model":"{{model}}","text":"{{text}}","stream":false,"language_boost":"auto","output_format":"hex","voice_setting":{"voice_id":"{{voice}}","speed":{{speed}},"vol":1,"pitch":0},"audio_setting":{"format":"mp3","sample_rate":32000,"bitrate":128000,"channel":1}}',
        audio_path: 'data.audio', audio_encoding: 'hex', error_path: 'base_resp.status_code', error_ok: '0' },
      note: { zh: '40 种语言，支持声音克隆。数字人的「声音」填 MiniMax 的 voice_id（在 MiniMax 控制台的音色库里复制）。', en: '40 languages, voice cloning. Set each digital human\'s voice to a MiniMax voice_id.' } },
    { id: 'openai-tts', label: 'OpenAI TTS', name: 'OpenAI TTS', base_url: 'https://api.openai.com/v1', model: 'gpt-4o-mini-tts', unit: 'k_chars', unit_cost: 0, extra: { voice: 'alloy' },
      note: { zh: '标准 OpenAI 接口，适合做备用。', en: 'Standard OpenAI format; good as a fallback.' } },
  ],
  video: [
    { id: 'seedance', label: 'Seedance 2.5 (BytePlus ModelArk)', name: 'Seedance (BytePlus)', base_url: 'https://ark.ap-southeast.bytepluses.com/api/v3', model: 'dreamina-seedance-2-5-260628', unit: 'call', unit_cost: 0,
      extra: { submit_path: '/contents/generations/tasks',
        body_template: `{"model":"{{model}}","content":${contentArrayV},"ratio":"{{aspect_ratio}}","duration":{{duration_int}},"resolution":"{{resolution}}","watermark":false,"generate_audio":true}`,
        items: contentItems, duration_min: 4, duration_max: 30, task_id_path: 'id', poll_path: '/contents/generations/tasks/{{id}}', status_path: 'status', video_url_path: 'content.video_url' },
      note: { zh: '需要先在 BytePlus 购买 Seedance 资源包并开通模型。导演台里的「Seedance 2.5 Flash」也用这个上游。分辨率以控制台为准（多数账号为 480p / 720p）。', en: 'Buy a Seedance resource pack and activate the model on BytePlus first. Also serves "Seedance 2.5 Flash".' } },
    { id: 'minimax-h3', label: 'MiniMax H3', name: 'MiniMax H3', base_url: 'https://api.minimax.io/v2', model: 'MiniMax-H3', unit: 'call', unit_cost: 0,
      extra: { submit_path: '/video_generation',
        body_template: `{"model":"{{model}}","content":${contentArray},"ratio":"{{aspect_ratio}}","duration":{{duration_int}},"resolution":"{{resolution}}"}`,
        items: contentItems, resolution_map: { '480p': '768P', '720p': '768P', '1080p': '2K', '2k': '2K', '4k': '2K' }, duration_min: 4, duration_max: 15,
        task_id_path: 'task_id', poll_path: '/query/video_generation/{{id}}', status_path: 'task.status', video_url_path: 'task.content.url' },
      note: { zh: '选「按量付费 API」。输出 768P 或 2K，自带音效。', en: 'Use the pay-as-you-go API. Outputs 768P or 2K with native audio.' } },
    { id: 'wan', label: 'Wan 2.7 (Alibaba Cloud, Singapore)', name: 'Wan (Alibaba)', base_url: 'https://dashscope-intl.aliyuncs.com/api/v1', model: 'wan2.7-t2v', unit: 'call', unit_cost: 0,
      extra: { submit_path: '/services/aigc/video-generation/video-synthesis', headers: { 'X-DashScope-Async': 'enable' },
        body_template: '{"model":"{{model}}","input":{"prompt":"{{prompt}}"},"parameters":{"resolution":"{{resolution}}","ratio":"{{aspect_ratio}}","duration":{{duration_int}},"prompt_extend":true,"watermark":false}}',
        resolution_map: { '480p': '720P', '720p': '720P', '1080p': '1080P', '2k': '1080P', '4k': '1080P' }, duration_min: 2, duration_max: 15,
        task_id_path: 'output.task_id', poll_path: '/tasks/{{id}}', status_path: 'output.task_status', video_url_path: 'output.video_url' },
      note: { zh: '文生视频，最长 15 秒，720P / 1080P。用新加坡区的 API Key。', en: 'Text-to-video up to 15 s, 720P / 1080P. Singapore-region key.' } },
    // Wan 3.0: one model for text / first-last frame / reference-to-video; inputs go in input.media[] ("Image 1" in the prompt = 1st image)
    { id: 'wan3', label: 'Wan 3.0 (Alibaba Cloud, Singapore)', name: 'Wan 3.0 (Alibaba)', base_url: 'https://dashscope-intl.aliyuncs.com/api/v1', model: 'wan3.0-video', unit: 'call', unit_cost: 0,
      extra: { submit_path: '/services/aigc/video-generation/video-synthesis', headers: { 'X-DashScope-Async': 'enable' },
        body_template: '{"model":"{{model}}","input":{"prompt":"{{prompt}}","media":[{{...image_url:wfirst}}{{...last_frame_url:wlast}}{{...reference_urls:wref}}{{...reference_video_urls:wvref}}]},"parameters":{"resolution":"{{resolution}}","ratio":"{{aspect_ratio}}","duration":{{duration_int}},"watermark":false}}',
        items: { wfirst: J({ type: 'first_frame', url: '$URL' }), wlast: J({ type: 'last_frame', url: '$URL' }), wref: J({ type: 'reference_image', url: '$URL' }), wvref: J({ type: 'reference_video', url: '$URL' }) },
        resolution_map: { '480p': '480P', '720p': '720P', '1080p': '1080P', '2k': '1080P', '4k': '1080P' }, duration_min: 2, duration_max: 30,
        task_id_path: 'output.task_id', poll_path: '/tasks/{{id}}', status_path: 'output.task_status', video_url_path: 'output.video_url' },
      note: { zh: '文生 / 首尾帧 / 多图和视频参考都用这一个模型，最长 30 秒，480P–1080P。用新加坡区的 API Key。', en: 'Text, first/last frame and image + video references in one model, up to 30 s. Singapore-region key.' } },
  ],
  talking: [
    { id: 'h3-talking', label: 'MiniMax H3 (portrait + voice)', name: 'MiniMax H3 talking', base_url: 'https://api.minimax.io/v2', model: 'MiniMax-H3', unit: 'call', unit_cost: 0,
      extra: { submit_path: '/video_generation',
        body_template: '{"model":"{{model}}","content":[{"type":"text","text":"The person in the first frame speaks the reference audio naturally, lips in sync, facing the camera."}{{...image_url:first}}{{...audio_url:audio}}],"ratio":"adaptive","duration":{{duration_int}},"resolution":"768P"}',
        items: contentItems, duration_min: 4, duration_max: 15,
        task_id_path: 'task_id', poll_path: '/query/video_generation/{{id}}', status_path: 'task.status', video_url_path: 'task.content.url' },
      note: { zh: '用数字人主图 + 上传的音频生成口播，每段最长 15 秒，长音频请分段上传。', en: 'Portrait + uploaded audio; up to 15 s per clip — split longer audio.' } },
    { id: 'wan-s2v', label: 'Wan 2.2 S2V digital human (Alibaba Cloud)', name: 'Wan S2V', base_url: 'https://dashscope-intl.aliyuncs.com/api/v1', model: 'wan2.2-s2v', unit: 'call', unit_cost: 0,
      extra: { submit_path: '/services/aigc/image2video/video-synthesis', headers: { 'X-DashScope-Async': 'enable' },
        body_template: '{"model":"{{model}}","input":{"image_url":"{{image_url}}","audio_url":"{{audio_url}}"},"parameters":{"resolution":"480P"}}',
        task_id_path: 'output.task_id', poll_path: '/tasks/{{id}}', status_path: 'output.task_status', video_url_path: 'output.results.video_url' },
      note: { zh: '专门的「图片 + 音频 → 说话视频」模型，音频不超过 20 秒。阿里云文档写明目前只在北京区开放：海外账号若开不通，请改用上面的 MiniMax H3。', en: 'Image + audio → talking video, audio ≤ 20 s. Alibaba lists it for the Beijing region only; use MiniMax H3 otherwise.' } },
  ],
  music: [
    { id: 'elevenlabs-music', label: 'ElevenLabs Music v2', name: 'ElevenLabs Music', base_url: 'https://api.elevenlabs.io/v1', model: 'music_v2', unit: 'call', unit_cost: 0,
      extra: { path: '/music', auth_header: 'xi-api-key', auth_scheme: '',
        body_template: '{"prompt":"{{prompt}}","music_length_ms":{{length_ms}},"model_id":"{{model}}","force_instrumental":true}' },
      note: { zh: '用授权素材训练，可商用（自助版不含电影、电视、游戏）。可指定时长，配乐长度与成片一致。', en: 'Trained on licensed music; commercial use (self-serve excludes film, TV, games). Length matches the cut.' } },
    { id: 'fal-minimax-music', label: 'MiniMax Music 2.5 (fal.ai)', name: 'MiniMax Music (fal)', base_url: 'https://fal.run', model: 'minimax-music-v2.5', unit: 'call', unit_cost: 0,
      extra: { path: '/fal-ai/minimax-music/v2.5', auth_scheme: 'Key', body_template: '{"prompt":"{{prompt}}","is_instrumental":true}', audio_path: 'audio.url', audio_encoding: 'url' },
      note: { zh: '每首约 $0.15，更便宜。不能指定时长：比成片短时会自动循环并淡出。MiniMax 官方已停止向新用户开放音乐 API，所以经 fal.ai 接入。', en: 'About $0.15 per track. Length is not selectable: shorter tracks loop and fade out. MiniMax closed its own music API to new users, hence fal.ai.' } },
  ],
  // LoRA skills run on fal.ai's queue API (submit → status_url → response_url); see server/lora.js. One key covers every skill.
  lora: [
    { id: 'fal-lora', label: 'fal.ai (LoRA skills)', name: 'fal.ai', base_url: 'https://queue.fal.run', model: '', unit: 'call', unit_cost: 0, extra: { auth_scheme: 'Key' },
      note: { zh: '在 fal.ai 控制台（fal.ai/dashboard/keys）创建 API Key 粘贴进来即可。图像技能约 $0.035 / 百万像素，MiniMax H3 视频 480p 约 $0.0625 / 秒（以 fal.ai 价格页为准）。如果配乐也选 fal.ai，同一个 Key 两处都能用。',
        en: 'Create a key at fal.ai/dashboard/keys and paste it here. Image skills about $0.035 per megapixel, MiniMax H3 video 480p about $0.0625 per second (see fal.ai pricing). The same key also works for fal.ai music.' } },
  ],
  image: [
    // Seedream takes 1-14 reference images as an array in "image" (omitted for text-to-image)
    { id: 'seedream', label: 'Seedream 5.5 (BytePlus ModelArk)', name: 'Seedream (BytePlus)', base_url: 'https://ark.ap-southeast.bytepluses.com/api/v3', model: 'dola-seedream-5-5-261028', unit: 'call', unit_cost: 0,
      extra: { submit_path: '/images/generations', body_template: '{"model":"{{model}}","prompt":"{{prompt}}","image":{{image_urls}},"size":"{{size}}","sequential_image_generation":"disabled","response_format":"url","watermark":false}',
        body_template_text: '{"model":"{{model}}","prompt":"{{prompt}}","size":"{{size}}","sequential_image_generation":"disabled","response_format":"url","watermark":false}', image_url_path: 'data.0.url', b64_path: 'data.0.b64_json' },
      note: { zh: '角色卡、场景剖面图、姿势参考都能用，最多 14 张参考图。和 Seedance 用同一个 BytePlus API Key。', en: 'Character / set sheets and pose references, up to 14 reference images. Same BytePlus key as Seedance.' } },
    // OpenAI GPT Image: JSON /images/edits with images[{image_url}] (1-16), /images/generations without; always returns base64
    { id: 'gpt-image', label: 'GPT Image 2.5 (OpenAI)', name: 'GPT Image (OpenAI)', base_url: 'https://api.openai.com/v1', model: 'gpt-image-2.5-sunburst', unit: 'call', unit_cost: 0,
      extra: { submit_path: '/images/edits', body_template: '{"model":"{{model}}","prompt":"{{prompt}}","images":{{image_urls:oimg}},"size":"{{size}}","quality":"high","n":1}',
        submit_path_text: '/images/generations', body_template_text: '{"model":"{{model}}","prompt":"{{prompt}}","size":"{{size}}","quality":"high","n":1}',
        items: { oimg: J({ image_url: '$URL' }) }, image_url_path: 'data.0.url', b64_path: 'data.0.b64_json' },
      note: { zh: '版面和文字最工整，适合带中文标注的角色卡。gpt-image-1 已于 2026-10-23 停用。', en: 'Best layout and text rendering. gpt-image-1 was shut down on 2026-10-23.' } },
    // xAI Grok Imagine: /images/edits with images[{url}] (up to 5), aspect_ratio + resolution instead of pixel size
    { id: 'grok-image', label: 'Grok Imagine Image 2.0 (xAI)', name: 'Grok Imagine (xAI)', base_url: 'https://api.x.ai/v1', model: 'grok-imagine-image-2.0', unit: 'call', unit_cost: 0,
      extra: { submit_path: '/images/edits', body_template: '{"model":"{{model}}","prompt":"{{prompt}}","images":{{image_urls:ximg}},"aspect_ratio":"{{aspect_ratio}}","resolution":"{{resolution}}","response_format":"url"}',
        submit_path_text: '/images/generations', body_template_text: '{"model":"{{model}}","prompt":"{{prompt}}","aspect_ratio":"{{aspect_ratio}}","resolution":"{{resolution}}","response_format":"url"}',
        items: { ximg: J({ type: 'image_url', url: '$URL' }) }, image_url_path: 'data.0.url', b64_path: 'data.0.b64_json' },
      note: { zh: '便宜、出图快，最多 5 张参考图，1K / 2K。', en: 'Cheap and fast, up to 5 reference images, 1K / 2K.' } },
    // any aggregator that speaks the OpenAI images API (fill in its address and model name)
    { id: 'image-compat', label: 'OpenAI-compatible aggregator', name: 'Image aggregator', base_url: 'https://YOUR-AGGREGATOR/v1', model: 'gpt-image-2.5-sunburst', unit: 'call', unit_cost: 0,
      extra: { submit_path: '/images/edits', body_template: '{"model":"{{model}}","prompt":"{{prompt}}","images":{{image_urls:oimg}},"size":"{{size}}","n":1}',
        submit_path_text: '/images/generations', body_template_text: '{"model":"{{model}}","prompt":"{{prompt}}","size":"{{size}}","n":1}',
        items: { oimg: J({ image_url: '$URL' }) }, image_url_path: 'data.0.url', b64_path: 'data.0.b64_json' },
      note: { zh: '聚合平台（一个 Key 调多家模型）：改成聚合平台的地址和它的模型名，例如 Seedream、GPT Image、Grok 的型号。', en: 'Aggregator (one key, many vendors): set its base URL and model name.' } },
  ],
};
