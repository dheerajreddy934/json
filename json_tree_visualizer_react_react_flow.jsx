import React, { useCallback, useMemo, useRef, useState } from 'react'
import ReactFlow, {
  ReactFlowProvider,
  addEdge,
  Background,
  Controls,
  useReactFlow,
} from 'reactflow'
import 'reactflow/dist/style.css'

// JSON Tree Visualizer
// - Paste JSON in textarea, click Generate Tree
// - Tree built with React Flow (nodes + edges)
// - Supports search by JSON path like $.user.address.city or items[0].name or user.address.city

// Node styling by type
const NODE_COLORS = {
  object: '#7c3aed', // purple
  array: '#16a34a', // green
  primitive: '#f59e0b', // orange
  highlight: '#ef4444', // red highlight
}

let nodeIdCounter = 1
const nextId = () => `node_${nodeIdCounter++}`

// Utility: parse a JSONPath-like string into segments
// Supports forms: $.a.b[0].c  or a.b[0].c  or items[0].name
function parsePath(path) {
  if (!path) return []
  let p = path.trim()
  if (p.startsWith('$')) p = p.slice(1)
  if (p.startsWith('.')) p = p.slice(1)
  const segments = []
  let buffer = ''
  for (let i = 0; i < p.length; i++) {
    const ch = p[i]
    if (ch === '.') {
      if (buffer.length) {
        segments.push(buffer)
        buffer = ''
      }
    } else if (ch === '[') {
      if (buffer.length) {
        segments.push(buffer)
        buffer = ''
      }
      // read until ]
      let j = i + 1
      let numBuf = ''
      while (j < p.length && p[j] !== ']') {
        numBuf += p[j]
        j++
      }
      if (numBuf.length) segments.push(Number(numBuf))
      i = j // skip to ]
    } else {
      buffer += ch
    }
  }
  if (buffer.length) segments.push(buffer)
  return segments
}

// Resolve path segments against an object
function resolvePath(obj, segments) {
  let cur = obj
  for (let seg of segments) {
    if (cur === undefined || cur === null) return undefined
    cur = cur[seg]
  }
  return cur
}

// Build nodes and edges recursively
function buildTreeFromJson(json, opts = {}) {
  nodeIdCounter = 1
  const nodes = []
  const edges = []
  const pathToNodeId = {}

  // We'll create a simple layout algorithm: x = depth * 300, y = order * 90
  const levelsCount = {}

  function layoutPos(depth) {
    if (!levelsCount[depth]) levelsCount[depth] = 0
    const idx = levelsCount[depth]++
    return { x: depth * 300, y: idx * 90 }
  }

  function visit(value, key, depth, path, parentId = null) {
    const id = nextId()
    const type = Array.isArray(value) ? 'array' : value !== null && typeof value === 'object' ? 'object' : 'primitive'

    const label =
      type === 'primitive' ? `${key ?? 'root'}: ${String(value)}` : key !== undefined ? String(key) : 'root'

    const pos = layoutPos(depth)

    nodes.push({
      id,
      data: { label, key, type, raw: value, path },
      position: pos,
      style: {
        padding: 10,
        borderRadius: 8,
        border: '2px solid rgba(0,0,0,0.05)',
        background: NODE_COLORS[type],
        color: '#fff',
        minWidth: 140,
      },
    })

    pathToNodeId[path] = id

    if (parentId) {
      edges.push({ id: `e_${parentId}_${id}`, source: parentId, target: id, animated: false })
    }

    if (type === 'object') {
      const obj = value
      for (const k of Object.keys(obj)) {
        visit(obj[k], k, depth + 1, path ? `${path}.${k}` : k, id)
      }
    } else if (type === 'array') {
      const arr = value
      for (let i = 0; i < arr.length; i++) {
        visit(arr[i], i, depth + 1, path ? `${path}[${i}]` : `[${i}]`, id)
      }
    }
  }

  visit(json, undefined, 0, '')
  return { nodes, edges, pathToNodeId }
}

// Main Component
export default function JSONTreeVisualizer() {
  return (
    <ReactFlowProvider>
      <VisualizerInner />
    </ReactFlowProvider>
  )
}

function VisualizerInner() {
  const [jsonText, setJsonText] = useState(`{
  "user": {
    "name": "Dheeraj",
    "age": 24,
    "address": {
      "city": "Bangalore",
      "zip": "560001"
    }
  },
  "items": [
    { "name": "apple", "qty": 4 },
    { "name": "banana", "qty": 2 }
  ]
}`)

  const [error, setError] = useState(null)
  const [nodes, setNodes] = useState([])
  const [edges, setEdges] = useState([])
  const [pathMap, setPathMap] = useState({})
  const [search, setSearch] = useState('')
  const reactFlowWrapper = useRef(null)
  const [rfInstance, setRfInstance] = useState(null)
  const rfHook = useReactFlow()

  const onLoadFlow = useCallback((instance) => {
    setRfInstance(instance)
  }, [])

  const handleGenerate = () => {
    setError(null)
    try {
      const parsed = JSON.parse(jsonText)
      const { nodes: builtNodes, edges: builtEdges, pathToNodeId } = buildTreeFromJson(parsed)
      setNodes(builtNodes)
      setEdges(builtEdges)
      setPathMap(pathToNodeId)
      // fit view after small delay
      setTimeout(() => {
        if (rfInstance) rfInstance.fitView({ padding: 0.1 })
      }, 150)
    } catch (e) {
      setError(e.message)
      setNodes([])
      setEdges([])
      setPathMap({})
    }
  }

  // Highlight nodes matching search
  const handleSearch = () => {
    setError(null)
    if (!search || !nodes.length) return

    const normalized = search.trim()
    const segments = parsePath(normalized)

    // try to find exact path
    // We have pathMap stored as keys like "user.address.city" or "[0]" style
    // Let's try constructing possible path strings to match our map keys
    const candidates = []

    // Build helper that walks through pathMap keys and checks if matching
    function tryExact() {
      // Candidate forms to check: rootless (user.address.city) or with $.
      const p1 = segments
        .map((s) => (typeof s === 'number' ? `[${s}]` : `${s}`))
        .join('.')

      // But our build uses dots and [i] combined: e.g., items[0].name
      // Let's assemble manually
      let assembled = ''
      for (let seg of segments) {
        if (typeof seg === 'number') assembled += `[${seg}]`
        else assembled += assembled === '' ? `${seg}` : `.${seg}`
      }
      candidates.push(assembled)
      candidates.push(p1)
      candidates.push(`$.\${assembled}`)
      candidates.push(assembled.replace(/\./g, '.'))
    }

    tryExact()

    let foundIds = []
    for (const c of candidates) {
      if (pathMap[c]) foundIds.push(pathMap[c])
    }

    // If no direct match, also try to resolve the segments against parsed JSON
    if (!foundIds.length && rfInstance && nodes.length) {
      try {
        const parsed = JSON.parse(jsonText)
        const resolved = resolvePath(parsed, segments)
        if (resolved !== undefined) {
          // try to find node whose data.raw strictly equals resolved and whose path ends with last segment
          const lastSeg = segments[segments.length - 1]
          for (let n of nodes) {
            if (n.data && n.data.key === lastSeg) {
              foundIds.push(n.id)
            }
          }
        }
      } catch (e) {
        // ignore
      }
    }

    if (!foundIds.length) {
      setError('No match found')
      // clear highlight
      setNodes((nds) => nds.map((n) => ({ ...n, style: { ...n.style, boxShadow: 'none' } })))
      return
    }

    // highlight found nodes
    const newNodes = nodes.map((n) => {
      if (foundIds.includes(n.id)) {
        const highlighted = {
          ...n,
          style: { ...n.style, background: NODE_COLORS.highlight, boxShadow: '0 0 0 4px rgba(239,68,68,0.15)' },
        }
        // pan/center to the first matched node
        if (rfInstance && foundIds[0] === n.id) {
          setTimeout(() => {
            try {
              rfInstance.setCenter(n.position.x, n.position.y, { zoom: 1.2, duration: 800 })
            } catch (e) {
              // ignore if API differs
            }
          }, 150)
        }
        return highlighted
      }
      return { ...n, style: { ...n.style, boxShadow: 'none', background: NODE_COLORS[n.data.type] } }
    })

    setNodes(newNodes)
    setError(`${foundIds.length} match(es) found`)
  }

  const handleReset = () => {
    setSearch('')
    setError(null)
    setNodes((nds) => nds.map((n) => ({ ...n, style: { ...n.style, background: NODE_COLORS[n.data.type], boxShadow: 'none' } })))
    if (rfInstance) rfInstance.fitView({ padding: 0.1 })
  }

  const onNodesChange = useCallback((changes) => {
    setNodes((nds) => nds.map((n) => n))
  }, [])

  const onEdgesChange = useCallback((changes) => {
    setEdges((eds) => eds.map((e) => e))
  }, [])

  return (
    <div style={{ display: 'flex', height: '100vh', gap: 12, padding: 12 }}>
      <div style={{ width: 360, minWidth: 280, maxWidth: 420, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h2 style={{ margin: 0 }}>JSON Tree Visualizer</h2>

        <label style={{ fontSize: 13, color: '#333' }}>Paste JSON</label>
        <textarea
          value={jsonText}
          onChange={(e) => setJsonText(e.target.value)}
          style={{ height: 220, fontFamily: 'monospace', fontSize: 13, padding: 8, borderRadius: 6 }}
        />
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={handleGenerate} style={{ padding: '8px 12px', borderRadius: 6 }}>
            Generate Tree
          </button>
          <button onClick={handleReset} style={{ padding: '8px 12px', borderRadius: 6 }}>
            Reset View
          </button>
        </div>

        <label style={{ fontSize: 13, color: '#333', marginTop: 8 }}>Search by JSON path</label>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="e.g. $.user.address.city  or items[0].name"
          style={{ padding: 8, borderRadius: 6, fontFamily: 'monospace' }}
        />
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={handleSearch} style={{ padding: '8px 12px', borderRadius: 6 }}>
            Search
          </button>
          <button
            onClick={() => {
              setSearch('')
              setError(null)
            }}
            style={{ padding: '8px 12px', borderRadius: 6 }}
          >
            Clear
          </button>
        </div>

        <div style={{ minHeight: 48, padding: 8, color: error ? '#b91c1c' : '#065f46', background: '#f8fafc', borderRadius: 6 }}>
          {error ? error : nodes.length ? `${Object.keys(pathMap).length} nodes generated` : 'No tree generated yet'}
        </div>

        <div style={{ marginTop: 8, fontSize: 13, color: '#555' }}>
          Tips:
          <ul>
            <li>Use <code>$.a.b[0].c</code> or <code>a.b[0].c</code> paths for searching.</li>
            <li>Click Generate Tree after pasting JSON to visualize.</li>
            <li>Highlight will center the matched node.</li>
          </ul>
        </div>
      </div>

      <div style={{ flex: 1, height: '100%', borderRadius: 8, border: '1px solid #e6e6e6' }} ref={reactFlowWrapper}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onInit={onLoadFlow}
          fitView
          style={{ width: '100%', height: '100%' }}
        >
          <Background />
          <Controls />
        </ReactFlow>
      </div>
    </div>
  )
}
