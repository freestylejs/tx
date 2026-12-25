import { tx } from '@tailwind-x/core'
import { templateById } from '../../shared/templates/index.ts'
import { chip, strip } from '../design/styles.js'

/** What the open template demonstrates: its summary and the APIs it uses. */
export function TemplateStrip({ templateId }: { readonly templateId: string }) {
    const template = templateById(templateId)
    return (
        <div {...tx.props(strip.root)} data-testid="template-apis">
            <span {...tx.props(strip.title)}>{template.title}</span>
            <span {...tx.props(strip.summary)}>{template.summary}</span>
            <ul aria-label="APIs used" {...tx.props(strip.apis)}>
                {template.apis.map((api) => (
                    <li key={api} {...tx.props(chip({ tone: 'neutral' }))}>
                        {api}
                    </li>
                ))}
            </ul>
        </div>
    )
}
