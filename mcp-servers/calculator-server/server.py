import ast
from decimal import Decimal, DecimalException, localcontext
from operator import add, mul, sub, truediv

from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings

server = FastMCP(
    "calculator-server", host="0.0.0.0", port=8003,
    stateless_http=True, json_response=True,
    transport_security=TransportSecuritySettings(
        allowed_hosts=["calculator-server:8003", "localhost:8003"],
    ),
)
OPERATIONS = {ast.Add: add, ast.Sub: sub, ast.Mult: mul, ast.Div: truediv}
MAX_MAGNITUDE = Decimal("1e100")


def number(node, expression):
    if isinstance(node, ast.Constant) and type(node.value) in (int, float):
        result = Decimal(ast.get_source_segment(expression, node))
    elif isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
        operand = number(node.operand, expression)
        result = -operand if isinstance(node.op, ast.USub) else operand
    elif isinstance(node, ast.BinOp) and type(node.op) in OPERATIONS:
        result = OPERATIONS[type(node.op)](number(node.left, expression), number(node.right, expression))
    else:
        raise ValueError("Unsupported arithmetic expression")
    if not result.is_finite() or abs(result) > MAX_MAGNITUDE:
        raise ValueError("Result is out of range")
    return result


@server.tool()
def calculate(expression: str) -> dict:
    """Evaluate arithmetic with decimal numbers, parentheses, and +, -, *, /."""
    expression = expression.strip()
    if not expression or len(expression) > 160:
        return {"error": "invalid_expression"}
    try:
        syntax = ast.parse(expression, mode="eval")
        if sum(1 for _ in ast.walk(syntax)) > 60:
            return {"error": "invalid_expression"}
        with localcontext() as context:
            context.prec = 28
            context.Emax = 100
            context.Emin = -100
            result = number(syntax.body, expression)
        return {"result": format(result.normalize(), "f")}
    except (SyntaxError, ValueError, DecimalException, RecursionError):
        return {"error": "invalid_expression"}


if __name__ == "__main__":
    server.run(transport="streamable-http")
