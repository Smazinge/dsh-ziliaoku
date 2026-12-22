/**
 * 面板打开性能回归：免费引擎（auto/ocr/rule）下不应探测 Agent 模型，
 * 避免 llm.resolveModelInfo 连模型服务拖慢面板；只有显式选 agent 才探测。
 */
import { createFixtureHarness } from './selftest.mjs'

const h = await createFixtureHarness('test-visual-setup-perf')
const { m, check } = h
try {
  h.apply()
  check('auto skips agent probe', m.shouldProbeAgent('auto') === false)
  check('ocr skips agent probe', m.shouldProbeAgent('ocr') === false)
  check('rule skips agent probe', m.shouldProbeAgent('rule') === false)
  check('agent triggers agent probe', m.shouldProbeAgent('agent') === true)
  check('auto never selects paid agent', m.chooseVisualEngine('auto', { ocr: true, rule: true, agent: true }) !== 'agent')
  h.summary()
} finally { h.close() }
