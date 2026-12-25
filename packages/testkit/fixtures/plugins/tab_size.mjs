// A plain plugin function, as projects write them: a functional root with its own values, and a static utility.
export default function tabSize({ addUtilities, matchUtilities }) {
    matchUtilities(
        { tab: (value) => ({ 'tab-size': value }) },
        { values: { 2: '2', 4: '4', 8: '8' } }
    )
    addUtilities({ '.text-glow': { 'text-shadow': '0 0 4px currentcolor' } })
}
