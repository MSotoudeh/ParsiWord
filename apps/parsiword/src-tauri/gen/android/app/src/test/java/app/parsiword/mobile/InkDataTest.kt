package app.parsiword.mobile

import org.junit.Assert.*
import org.junit.Test

class InkDataTest {
    private fun input(orientation: String = "0.3", x: String = "40") = """[{"erase":false,"highlight":false,"color":"#123a47","width":3,"points":[{"x":$x,"y":30,"pressure":0.7,"tilt":0.2,"orientation":$orientation,"time":100}]}]"""
    @Test fun preservesPressureTiltOrientationAndTime() {
        val point = InkData.parse(input()).getJSONObject(0).getJSONArray("points").getJSONObject(0)
        assertEquals(.7, point.getDouble("pressure"), .00001)
        assertEquals(.3, point.getDouble("orientation"), .00001)
        assertEquals(100L, point.getLong("time"))
    }
    @Test fun rejectsOutOfRangeAzimuth() {
        assertThrows(IllegalArgumentException::class.java) { InkData.parse(input("1000")) }
    }
    @Test fun rejectsPointsOutsideThePortableCanvas() {
        assertThrows(IllegalArgumentException::class.java) { InkData.parse(input(x = "961")) }
    }
    @Test fun rejectsExcessiveStrokeCollections() {
        val stroke = input().removePrefix("[").removeSuffix("]")
        assertThrows(IllegalArgumentException::class.java) { InkData.parse("[" + List(251) { stroke }.joinToString(",") + "]") }
    }
}
