import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from '@babel/parser';
import { type Node, traverseFast } from '@babel/types';
import { parse as parseLua } from 'luaparse';

export function parseTypeScript(source: string) {
    return parse(source, { sourceType: 'module', plugins: ['typescript'], attachComment: false });
}

function memberName(node: Node): string | undefined {
    if (node.type === 'Identifier') return node.name;
    if (node.type === 'StringLiteral') return node.value;
    if (node.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0]?.value.cooked ?? undefined;
    return undefined;
}

export function jsonBoundaryErrors(file: string, source: string): string[] {
    const errors: string[] = [];
    function report(node: Node) {
        errors.push(
            `${file}:${node.loc?.start.line}: decode JSON as unknown through helpers/lib/schema.ts and validate before use`,
        );
    }
    traverseFast(parseTypeScript(source).program, (node) => {
        if (node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression') {
            if (memberName(node.object) === 'JSON' && memberName(node.property) === 'parse') report(node);
        }
        if (
            node.type === 'VariableDeclarator' &&
            node.id.type === 'ObjectPattern' &&
            node.init &&
            memberName(node.init) === 'JSON'
        ) {
            for (const field of node.id.properties) {
                if (field.type === 'ObjectProperty' && memberName(field.key) === 'parse') report(field);
            }
        }
        if (node.type !== 'CallExpression' && node.type !== 'OptionalCallExpression') return;
        let method = node.callee;
        if (
            (method.type === 'MemberExpression' || method.type === 'OptionalMemberExpression') &&
            ['bind', 'apply', 'call'].includes(memberName(method.property) ?? '')
        )
            method = method.object;
        if (
            (method.type === 'MemberExpression' || method.type === 'OptionalMemberExpression') &&
            memberName(method.property) === 'json' &&
            memberName(method.object) !== 'Response'
        )
            report(node);
    });
    return errors;
}

export function checkJsonBoundaries(root: string): number {
    const errors: string[] = [];
    for (const file of new Bun.Glob('{helpers,script-opts}/**/*.ts').scanSync({ cwd: root })) {
        if (file.replaceAll('\\', '/') === 'helpers/lib/schema.ts') continue;
        const source = readFileSync(join(root, file), 'utf8');
        if (source.includes('json') || source.includes('JSON')) errors.push(...jsonBoundaryErrors(file, source));
    }
    for (const error of errors) console.error(error);
    return errors.length ? 1 : 0;
}

export function commentErrors(file: string, source: string): string[] {
    const comments = file.endsWith('.lua')
        ? parseLua(source, { luaVersion: 'LuaJIT', locations: true, comments: true }).comments
        : parseTypeScript(source).comments;
    return (comments ?? []).map((c) => `${file}:${c.loc?.start.line}: source comments are prohibited`);
}

export function checkComments(root: string): number {
    const errors: string[] = [];
    function visit(dir: string) {
        for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
            const file = join(dir, entry.name);
            if (entry.isDirectory()) {
                if (!['.git', 'node_modules', 'tmp', 'backup', 'git'].includes(entry.name)) visit(file);
            } else if (/\.(ts|lua)$/.test(file)) {
                try {
                    errors.push(...commentErrors(file, readFileSync(join(root, file), 'utf8')));
                } catch (error) {
                    errors.push(`${file}: ${error instanceof Error ? error.message : error}`);
                }
            }
        }
    }
    visit('');
    for (const message of errors) console.error(message);
    return errors.length ? 1 : 0;
}
